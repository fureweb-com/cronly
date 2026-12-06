import { commandError } from './cli.mjs'
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, unlinkSync, utimesSync } from 'fs'
import { join } from 'path'
import { t } from './i18n.mjs'
import { atomicWrite, runScheduler } from './native-scheduler.mjs'
import { withCrontabLock } from './lock.mjs'
import { beginWait, result, reportRun, waitOptions } from './run-result.mjs'
import { systemdRuns } from './systemd-run.mjs'
import { parseTime } from './schedule.mjs'

const prefix = 'cronly-service-'
const marker = '# Cronly managed system service timer v1'
const stem = '[A-Za-z0-9][A-Za-z0-9_.:-]{0,165}(?:@[A-Za-z0-9][A-Za-z0-9_.:-]{0,48})?'
const servicePattern = new RegExp('^' + stem + '\\.service$')
const timerPattern = new RegExp('^' + stem + '\\.timer$')
const unitTypeSuffix = /\.(?:service|socket|device|mount|automount|swap|target|path|timer|slice|scope)$/
const timerProperties = 'LoadState,FragmentPath,DropInPaths,Unit,UnitFileState,ActiveState,NextElapseUSecRealtime,NeedDaemonReload'
const timerName = service => prefix + service.slice(0, -'.service'.length) + '.timer'

function requirePattern(value, pattern, message) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error(message)
  return value
}

function validateSpec({ service, calendar, accuracy, persistent }) {
  requirePattern(service, servicePattern, 'A concrete .service unit name is required')
  if (!Array.isArray(calendar) || calendar.length === 0 || calendar.length > 16) {
    throw new Error('One to sixteen OnCalendar values are required')
  }
  for (const value of calendar) {
    requirePattern(value, /^(?!-)[\x20-\x24\x26-\x7e]{1,240}$/, 'Invalid OnCalendar value')
    if (value !== value.trim() || value.endsWith('\\')) throw new Error('Invalid OnCalendar value')
  }
  requirePattern(accuracy, /^\d+(?:\.\d+)?(?:us|ms|s|min|h)$/, 'Accuracy must include a duration unit, for example 10s')
  if (typeof persistent !== 'boolean') throw new Error('Persistent must be true or false')
}

export function buildServiceTimer(spec) {
  validateSpec(spec)
  const { service, calendar, accuracy, persistent } = spec
  return [
    marker,
    '[Unit]',
    `Description=Cronly schedule for ${service}`,
    '',
    '[Timer]',
    ...calendar.map(value => 'OnCalendar=' + value),
    'AccuracySec=' + accuracy,
    'Persistent=' + persistent,
    'Unit=' + service,
    '',
    '[Install]',
    'WantedBy=timers.target',
    '',
  ].join('\n')
}

export function parseServiceTimer(contents, expectedService) {
  let section
  let install = false
  const seen = new Set()
  const spec = { service: expectedService, calendar: [], accuracy: '1min', persistent: false }
  for (const line of contents.split(/\r?\n/)) {
    const text = line.trim()
    if (!text || text.startsWith('#') || text.startsWith(';')) continue
    if (['[Unit]', '[Timer]', '[Install]'].includes(text)) {
      section = text
      continue
    }
    const separator = text.indexOf('=')
    const key = text.slice(0, separator).trim()
    const value = text.slice(separator + 1).trim()
    const slot = section + key
    if (separator < 1 || (key !== 'OnCalendar' && seen.has(slot))) throw new Error('Unsupported timer directive: ' + text)
    seen.add(slot)
    if (slot === '[Unit]Description') continue
    if (slot === '[Timer]OnCalendar') spec.calendar.push(value)
    else if (slot === '[Timer]Unit' && value === expectedService) spec.service = value
    else if (slot === '[Timer]AccuracySec') spec.accuracy = value
    else if (slot === '[Timer]Persistent' && /^(true|false|yes|no|on|off|1|0)$/.test(value)) spec.persistent = /^(true|yes|on|1)$/.test(value)
    else if (slot === '[Install]WantedBy' && value === 'timers.target') install = true
    else throw new Error('Unsupported timer directive: ' + text)
  }
  if (!install) throw new Error('The timer must be installed under timers.target')
  validateSpec(spec)
  return spec
}

function regularFile(path) {
  try {
    const stat = lstatSync(path)
    if (!stat.isFile()) throw new Error('Expected a regular file: ' + path)
    return stat
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

const file = path => regularFile(path) ? readFileSync(path, 'utf8') : null

function unlink(path) {
  try { unlinkSync(path) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

function preserveStamp(from, to, copied) {
  const stat = regularFile(from)
  if (!stat) return
  copyFileSync(from, to, constants.COPYFILE_EXCL)
  copied.add(to)
  utimesSync(to, stat.atime, stat.mtime)
}

function getProperties(output) {
  return Object.fromEntries(output.split('\n').filter(line => line.includes('=')).map(line => {
    const separator = line.indexOf('=')
    return [line.slice(0, separator), line.slice(separator + 1)]
  }))
}

export function createServiceScheduler({
  unitDir = '/etc/systemd/system',
  stampDir = '/var/lib/systemd/timers',
  backupDir = '/var/lib/cronly',
  lockPath = '/run/cronly-system-service.lock',
  execute = runScheduler,
} = {}) {
  async function command(binary, args, track) {
    const result = await execute('/usr/bin/' + binary, args, track)
    if (!result.ok) throw new Error(binary + ': ' + result.detail)
    return result.output
  }
  const analyze = (args, track) => command('systemd-analyze', args, track)
  const ctl = (track, ...args) => command('systemctl', ['--system', '--no-pager', ...args], track)
  const lock = action => withCrontabLock(action, { lockPath })
  const unitPath = name => join(unitDir, name)
  const writeTimer = (name, raw, mode = 0o644) => atomicWrite(unitPath(name), raw, { mode })
  const stampPath = name => join(stampDir, 'stamp-' + name)

  async function inspect(name, properties, track) {
    const output = await ctl(track, 'show', '--property=' + properties, '--', name)
    return getProperties(output)
  }

  function readManaged(service) {
    requirePattern(service, servicePattern, 'A concrete .service unit name is required')
    const timer = timerName(service)
    const raw = file(unitPath(timer))
    if (raw === null) return null
    const spec = parseServiceTimer(raw, service)
    if (raw !== buildServiceTimer(spec)) throw new Error('Timer is not the Cronly definition: ' + timer)
    return { ...spec, timer, raw }
  }

  function matchesTimerDefinition(entry, state) {
    return state.FragmentPath === unitPath(entry.timer) && !state.DropInPaths && state.Unit === entry.service
  }

  async function managedTimerState(entry, track) {
    const state = await inspect(entry.timer, timerProperties, track)
    if (state.LoadState !== 'loaded' || !matchesTimerDefinition(entry, state)) {
      throw new Error('Timer has a foreign definition or could not be loaded: ' + entry.timer)
    }
    return state
  }

  async function validateTrigger(service, allowed, track) {
    const state = await inspect(service, 'Id,LoadState,TriggeredBy', track)
    if (state.Id !== service || state.LoadState !== 'loaded') throw new Error('Expected an existing system service: ' + service)
    const timers = (state.TriggeredBy || '').split(/\s+/).filter(unit => unit.endsWith('.timer'))
    const duplicate = timers.find(timer => timer !== allowed)
    if (duplicate) throw new Error(`Service ${service} already has timer ${duplicate}`)
  }

  async function validateSchedule(spec, allowedTimer, track) {
    validateSpec(spec)
    await validateTrigger(spec.service, allowedTimer, track)
    for (const expression of spec.calendar) await analyze(['calendar', expression], track)
  }

  async function prepare(spec, old, track) {
    await validateSchedule(spec, old?.timer, track)
    const timer = timerName(spec.service)
    const state = await inspect(timer, timerProperties, track)
    if (file(unitPath(timer)) !== null || state.LoadState !== 'not-found') {
      throw new Error('A timer already exists: ' + timer)
    }
    if (file(stampPath(timer)) !== null) throw new Error('Remove the obsolete timer timestamp before adding ' + timer)
    return { ...spec, timer, old }
  }

  async function prepareMigration(name, track) {
    requirePattern(name, timerPattern, 'An existing .timer unit name is required')
    if (name.startsWith(prefix)) throw new Error('This timer already belongs to Cronly: ' + name)
    const state = await inspect(name, timerProperties, track)
    if (state.FragmentPath !== unitPath(name) || state.DropInPaths || state.LoadState !== 'loaded' ||
        state.UnitFileState !== 'enabled' || state.ActiveState !== 'active') {
      throw new Error('Migration requires an enabled, active local timer with no drop-ins: ' + name)
    }
    const raw = file(unitPath(name))
    if (raw === null) throw new Error('Timer file is missing: ' + name)
    const mode = lstatSync(unitPath(name)).mode & 0o777
    return prepare(parseServiceTimer(raw, state.Unit), { timer: name, raw, mode }, track)
  }

  async function confirmNew(plan, track) {
    const state = await inspect(plan.timer, timerProperties, track)
    if (!matchesTimerDefinition(plan, state) || state.UnitFileState !== 'enabled' || state.ActiveState !== 'active') {
      throw new Error('Cannot verify the new timer: ' + plan.timer)
    }
    await validateTrigger(plan.service, plan.timer, track)
  }

  async function replace(plans, track) {
    const old = plans.filter(plan => plan.old).map(plan => plan.old)
    const oldNames = old.map(timer => timer.timer)
    const newNames = plans.map(plan => plan.timer)
    let backup = null
    const staged = []
    const copied = new Set()
    let stoppedOld = false
    let enabledNew = false
    if (old.length) {
      mkdirSync(backupDir, { recursive: true, mode: 0o700 })
      backup = mkdtempSync(join(backupDir, 'timers-'))
      for (const { timer, raw } of old) atomicWrite(join(backup, timer), raw)
    }

    try {
      for (const plan of plans) {
        writeTimer(plan.timer, buildServiceTimer(plan))
        staged.push(plan.timer)
      }
      await analyze(['verify', ...newNames.map(unitPath)], track)
      if (old.length) {
        // Stop every old timer before enabling any successor. An in-flight
        // service is left alone and the same service unit prevents overlap.
        stoppedOld = true
        await ctl(track, 'disable', '--now', '--', ...oldNames)
        for (const plan of plans) {
          if (plan.persistent) preserveStamp(stampPath(plan.old.timer), stampPath(plan.timer), copied)
          unlinkSync(unitPath(plan.old.timer))
        }
      }
      await ctl(track, 'daemon-reload')
      enabledNew = true
      await ctl(track, 'enable', '--now', '--', ...newNames)
      for (const plan of plans) await confirmNew(plan, track)
      for (const name of oldNames) {
        const state = await inspect(name, timerProperties, track)
        if (state.LoadState !== 'not-found' || state.ActiveState !== 'inactive') throw new Error('Old timer is still loaded: ' + name)
      }
    } catch (error) {
      try {
        if (enabledNew) await ctl(track, 'disable', '--now', '--', ...newNames)
        for (const name of staged) {
          unlink(unitPath(name))
          const stamp = stampPath(name)
          if (enabledNew || copied.has(stamp)) unlink(stamp)
        }
        if (stoppedOld) {
          for (const { timer, raw, mode } of old) writeTimer(timer, raw, mode)
        }
        await ctl(track, 'daemon-reload')
        if (stoppedOld) await ctl(track, 'enable', '--now', '--', ...oldNames)
      } catch (rollbackError) {
        throw new Error(`${error.message}; rollback failed: ${rollbackError.message}${backup ? '; originals: ' + backup : ''}`)
      }
      throw error
    }
    return { timers: plans.map(({ old, raw, ...plan }) => plan), backup }
  }

  async function updateTimer(previous, spec, track) {
    const { timer } = previous
    await validateSchedule(spec, timer, track)
    const state = await managedTimerState(previous, track)
    const raw = buildServiceTimer(spec)
    const result = { timers: [{ ...spec, timer }], backup: null }
    if (raw === previous.raw && state.NeedDaemonReload !== 'yes') return result

    const path = unitPath(timer)
    const mode = lstatSync(path).mode & 0o777
    async function reloadTimer() {
      await ctl(track, 'daemon-reload')
      await managedTimerState(previous, track)
      await validateTrigger(spec.service, timer, track)
      if (state.ActiveState === 'active') await ctl(track, 'restart', '--', timer)
    }

    writeTimer(timer, raw, mode)
    let reloadAttempted = false
    try {
      await analyze(['verify', path], track)
      reloadAttempted = true
      await reloadTimer()
    } catch (error) {
      try {
        writeTimer(timer, previous.raw, mode)
        if (reloadAttempted) await reloadTimer()
      } catch (rollbackError) {
        throw new Error(`${error.message}; rollback failed: ${rollbackError.message}`)
      }
      throw error
    }
    return result
  }

  return {
    async add(options) {
      return lock(async track => {
        const previous = readManaged(options.service)
        const spec = {
          service: options.service, calendar: options.calendar,
          accuracy: options.accuracy ?? previous?.accuracy ?? '1s',
          persistent: options.persistent ?? previous?.persistent ?? true,
        }
        if (previous) return updateTimer(previous, spec, track)
        return replace([await prepare(spec, undefined, track)], track)
      })
    },
    async migrate(names, { dryRun = false } = {}) {
      if (!names.length || new Set(names).size !== names.length) throw new Error('Supply unique timer names to migrate')
      const plan = async track => {
        const plans = []
        for (const name of names) plans.push(await prepareMigration(name, track))
        if (dryRun) return plans.map(({ old, ...entry }) => ({ ...entry, replaces: old.timer }))
        return replace(plans, track)
      }
      return dryRun ? plan() : lock(plan)
    },
    async list() {
      const entries = []
      for (const name of readdirSync(unitDir).sort()) {
        if (!name.startsWith(prefix) || !name.endsWith('.timer')) continue
        const entry = readManaged(name.slice(prefix.length, -'.timer'.length) + '.service')
        const state = await inspect(name, timerProperties)
        entries.push({
          service: entry.service, timer: name, calendar: entry.calendar, persistent: entry.persistent,
          active: state.ActiveState, enabled: state.UnitFileState, next: state.NextElapseUSecRealtime,
        })
      }
      return entries
    },
    async monitor(service) {
      const entry = readManaged(service)
      if (!entry) throw commandError('NOT_FOUND', 'No Cronly timer for ' + service)
      await managedTimerState(entry)
      return systemdRuns(service, '--system', command)
    },
    async run(service, noBlock = false) {
      if (!readManaged(service)) throw commandError('NOT_FOUND', 'No Cronly timer for ' + service)
      await ctl(undefined, 'start', ...(noBlock ? ['--no-block'] : []), '--', service)
    },
    async logs(service, tail) {
      if (!readManaged(service)) throw commandError('NOT_FOUND', 'No Cronly timer for ' + service)
      const state = await inspect(service, 'LogNamespace')
      const args = ['--no-pager', '--unit=' + service]
      if (state.LogNamespace) args.push('--namespace=' + state.LogNamespace)
      if (tail !== undefined) {
        requirePattern(tail, /^[1-9]\d{0,5}$/, 'Tail must be a positive number of lines')
        args.push('--lines=' + tail)
      }
      return command('journalctl', args)
    },
    async remove(service) {
      await lock(async track => {
        const entry = readManaged(service)
        if (!entry) throw commandError('NOT_FOUND', 'No Cronly timer for ' + service)
        const state = await inspect(entry.timer, timerProperties, track)
        if (!matchesTimerDefinition(entry, state)) {
          throw new Error('Cannot remove a timer with a foreign definition: ' + entry.timer)
        }
        try {
          await ctl(track, 'disable', '--now', '--', entry.timer)
          unlinkSync(unitPath(entry.timer))
          await ctl(track, 'daemon-reload')
        } catch (error) {
          writeTimer(entry.timer, entry.raw)
          await ctl(track, 'daemon-reload')
          if (state.UnitFileState === 'enabled') await ctl(track, 'enable', '--', entry.timer)
          if (state.ActiveState === 'active') await ctl(track, 'start', '--', entry.timer)
          throw error
        }
        unlink(stampPath(entry.timer))
      })
    },
  }
}

export const serviceUsage = `cronly service — Schedule existing Linux systemd services

  cronly service add NAME --daily HH:MM
  cronly service add NAME --on-calendar "SYSTEMD CALENDAR"
  cronly service migrate OLD.timer [MORE.timer ...] [--dry-run]
  cronly service list
  cronly service run NAME [--wait] [--timeout SECONDS] [--json]
  cronly service status NAME [--json]
  cronly service logs NAME [--tail 20]
  cronly service remove NAME

Repeat add to reschedule a service. Both forms accept --accuracy DURATION and --persistent true|false.
Add, migration and removal require root. Service files are never changed.
`

function serviceCalendar(flags) {
  const native = flags['on-calendar']
  if (flags.daily === undefined) {
    if (native === undefined) throw new Error(t('service.schedule_required'))
    return native
  }
  if (native !== undefined) throw new Error(t('schedule.SCHEDULE_CONFLICT', { detail: '--daily, --on-calendar' }))
  if (flags.daily === true || flags.daily === '') throw new Error(t('errors.missing_value', { flag: '--daily' }))
  if (!parseTime(flags.daily)) throw new Error(t('schedule.INVALID_TIME', { detail: flags.daily }))
  return `*-*-* ${flags.daily}:00`
}

export async function systemServiceCommand(args, flags, {
  platform = process.platform,
  userId = process.getuid?.(),
  scheduler = createServiceScheduler(),
  print = console.log,
  write = process.stdout.write.bind(process.stdout),
} = {}) {
  const [action, ...names] = args
  if (!action && Object.keys(flags).every(key => key === 'lang')) {
    print(serviceUsage)
    return
  }
  const options = { add: ['daily', 'on-calendar', 'accuracy', 'persistent'], migrate: ['dry-run'], list: ['json'], run: ['wait', 'timeout', 'json'], status: ['json'], logs: ['tail'], remove: [] }
  if (!Object.prototype.hasOwnProperty.call(options, action)) throw new Error('Invalid service command. Run cronly service --help')
  if (Object.keys(flags).some(key => key !== 'lang' && !options[action].includes(key))) throw new Error('Unexpected service command option')
  if (action === 'migrate' ? !names.length : names.length !== (action === 'list' ? 0 : 1)) throw new Error('Invalid number of unit names')
  if (platform !== 'linux') throw new Error('System service scheduling is available only on Linux')
  const timeout = waitOptions(flags)
  const dryRun = flags['dry-run']
  if (dryRun !== undefined && dryRun !== true) throw new Error('--dry-run does not accept a value')
  if ((['add', 'remove'].includes(action) || action === 'migrate' && !dryRun) && userId !== 0) {
    throw new Error('Add, migration and removal require root')
  }

  if (action === 'migrate') {
    print(JSON.stringify(await scheduler.migrate(names, { dryRun }), null, 2))
    return
  }
  if (action === 'list') {
    print(JSON.stringify(await scheduler.list(), null, 2))
    return
  }

  const [name] = names
  const unit = typeof name === 'string' && !unitTypeSuffix.test(name) ? name + '.service' : name
  const service = requirePattern(unit, servicePattern, t('service.invalid_name'))
  if (action === 'add') {
    const spec = { service, accuracy: flags.accuracy }
    if (flags.persistent !== undefined) {
      spec.persistent = requirePattern(flags.persistent, /^(true|false)$/, 'Persistent must be true or false') === 'true'
    }
    spec.calendar = [serviceCalendar(flags)]
    print(JSON.stringify(await scheduler.add(spec), null, 2))
  } else if (action === 'status') {
    reportRun('systemd-system', service, await (await scheduler.monitor(service)).status(), print)
  } else if (action === 'run' && (flags.wait || flags.json)) {
    let current = result('requested')
    if (flags.wait) {
      const wait = await beginWait(await scheduler.monitor(service), timeout)
      current = await wait()
    } else await scheduler.run(service, true)
    return reportRun('systemd-system', service, current, print)
  } else if (action === 'logs') {
    write(await scheduler.logs(service, flags.tail))
  } else {
    await scheduler[action](service)
  }
}
