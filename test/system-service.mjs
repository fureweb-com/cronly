import assert from 'assert/strict'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseArgv } from '../lib/cli.mjs'
import { buildServiceTimer, createServiceScheduler, parseServiceTimer, systemServiceCommand } from '../lib/system-service.mjs'

const service = 'example.service'
const old = 'example.timer'
const timer = 'cronly-service-example.timer'
const spec = { service, calendar: ['*-*-* *:*:05 Asia/Seoul'], accuracy: '10s', persistent: true }
const serviceContents = '[Service]\nUser=dedicated\nEnvironmentFile=/etc/service.env\nExecStart=/opt/bin/job\n'
const oldContents = `[Unit]
Description=The old timer

[Timer]
OnCalendar=${spec.calendar[0]}
AccuracySec=10s
Persistent=yes
Unit=${service}

[Install]
WantedBy=timers.target
`

async function fixture(action, { existing = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cronly-system-service-'))
  const unitDir = join(dir, 'units'), stampDir = join(dir, 'stamps'), backupDir = join(dir, 'backup')
  const path = name => join(unitDir, name)
  const stamp = name => join(stampDir, 'stamp-' + name)
  const enabled = new Set(), calls = [], analyzed = [], journals = []
  const faults = { enable: '', reload: 0, foreign: '', backup: '' }
  mkdirSync(unitDir)
  mkdirSync(stampDir)
  writeFileSync(path(service), serviceContents)
  if (existing) {
    writeFileSync(path(old), oldContents)
    writeFileSync(stamp(old), '')
    utimesSync(stamp(old), new Date(0), new Date(1234567890000))
    enabled.add(old)
  }
  const scheduler = createServiceScheduler({
    unitDir, stampDir, backupDir,
    lockPath: join(dir, 'lock'),
    async execute(binary, args, track) {
      const ok = (output = '') => ({ ok: true, output })
      const fail = detail => ({ ok: false, detail })
      if (binary === '/usr/bin/systemd-analyze') {
        analyzed.push(args)
        if (args[0] === 'verify' && faults.verify) return fail('timer verification failed')
        return args[1] === faults.backup ? fail('calendar invalid') : ok()
      }
      if (binary === '/usr/bin/journalctl') {
        journals.push(args)
        return ok('Service complete\n')
      }
      assert.equal(binary, '/usr/bin/systemctl')
      assert.deepEqual(args.slice(0, 2), ['--system', '--no-pager'])
      args = args.slice(2)
      const [verb] = args
      const names = args.slice(args.indexOf('--') + 1)
      calls.push(args)
      if (verb === 'show') {
        const [name] = names
        const loaded = existsSync(path(name))
        const triggers = [...enabled].filter(unit => fileTarget(unit) === name)
        if (faults.foreign) triggers.push(faults.foreign)
        const props = {
          Id: name, LoadState: loaded ? 'loaded' : 'not-found',
          FragmentPath: loaded ? path(name) : '', DropInPaths: '',
          UnitFileState: enabled.has(name) ? 'enabled' : loaded ? 'disabled' : '',
          ActiveState: enabled.has(name) ? 'active' : 'inactive',
          Unit: loaded && name.endsWith('.timer') ? fileTarget(name) : '',
          TriggeredBy: triggers.join(' '), NextElapseUSecRealtime: 'next',
          LogNamespace: faults.namespace ?? 'example-journal',
          ...faults.properties?.(name, loaded, enabled.has(name)),
        }
        return ok(Object.entries(props).map(([key, value]) => key + '=' + value).join('\n'))
      }
      if (verb === 'start' && names[0]?.endsWith('.service')) {
        assert.equal(readFileSync(path(names[0]), 'utf8'), serviceContents)
        return ok()
      }
      assert.equal(typeof track, 'function')
      if (verb === 'enable' || verb === 'start') {
        for (const name of names) {
          enabled.add(name)
          assert.equal([...enabled].filter(unit => fileTarget(unit) === fileTarget(name)).length, 1)
          if (name === faults.enable) return fail('partial enable failed')
        }
      } else if (verb === 'restart') {
        assert.deepEqual(names, [timer])
        if (faults.restart > 0) {
          faults.restart--
          return fail('restart failed')
        }
      } else if (verb === 'disable') {
        if (names.includes(faults.disable)) return fail('disable failed')
        faults.beforeDisable?.(names)
        for (const name of names) enabled.delete(name)
      } else if (verb === 'daemon-reload' && faults.reload > 0) {
        faults.reload--
        return fail('reload failed')
      }
      return ok()
    },
  })
  function fileTarget(name) {
    return existsSync(path(name)) && statSync(path(name)).isFile() ? /^Unit=(.+)$/m.exec(readFileSync(path(name), 'utf8'))?.[1] : undefined
  }
  try { return await action({ scheduler, dir, path, stamp, enabled, calls, analyzed, journals, faults }) }
  finally { rmSync(dir, { recursive: true, force: true }) }
}

export async function runSystemServiceTests({ test, testAsync }) {
  test('system service timer accepts native calendar data without changing its service', () => {
    assert.deepEqual(parseServiceTimer(oldContents, service), spec)
    assert.deepEqual(parseServiceTimer(buildServiceTimer(spec), service), spec)
    const implicit = '[Timer]\nOnCalendar=hourly\n[Install]\nWantedBy=timers.target\n'
    assert.deepEqual(parseServiceTimer(implicit, service), {
      service, calendar: ['hourly'], accuracy: '1min', persistent: false,
    })
    for (const contents of [
      oldContents.replace('Unit=example.service', 'Unit=other.service'),
      oldContents.replace('AccuracySec=10s', 'OnBootSec=10s'),
      oldContents.replace('AccuracySec=10s', 'RandomizedDelaySec=10s'),
      oldContents.replace('AccuracySec=10s', 'AccuracySec=10s\nAccuracySec=20s'),
      oldContents.replace('WantedBy=timers.target', ''),
      oldContents.replace('Persistent=yes', 'Persistent=maybe'),
      oldContents.replace('Persistent=yes', 'Persistent'),
      oldContents.replace('OnCalendar=' + spec.calendar[0] + '\n', ''),
      oldContents.replace('AccuracySec=10s', 'AccuracySec=all'),
    ]) assert.throws(() => parseServiceTimer(contents, service))
    for (const options of [
      { service: '../../victim.service' }, { service: 'template@.service' }, { service: 5 },
      { calendar: [] }, { calendar: ['--help'] }, { calendar: ['hourly\nUnit=bad'] },
      { calendar: ['hourly%'] }, { calendar: ['daily\\'] }, { calendar: [' daily'] },
      { accuracy: 12 }, { persistent: 'true' },
    ]) assert.throws(() => buildServiceTimer({ ...spec, ...options }))
  })

  await testAsync('system service migration previews and replaces two timers as a batch without service changes', () => fixture(async ctx => {
    const { scheduler, path, stamp, enabled, calls } = ctx
    const second = 'other.service', secondOld = 'other.timer', secondNew = 'cronly-service-other.timer'
    writeFileSync(path(second), serviceContents)
    writeFileSync(path(secondOld), oldContents.replaceAll(service, second))
    enabled.add(secondOld)
    const preview = await scheduler.migrate([old, secondOld], { dryRun: true })
    assert.deepEqual(preview.map(entry => [entry.service, entry.replaces, entry.calendar]), [
      [service, old, spec.calendar], [second, secondOld, spec.calendar],
    ])
    assert.equal(calls.some(([verb]) => verb === 'disable' || verb === 'enable'), false)
    const outcome = await scheduler.migrate([old, secondOld])
    assert.deepEqual([...enabled], [timer, secondNew])
    assert.deepEqual(outcome.timers.map(entry => entry.timer), [timer, secondNew])
    for (const name of [old, secondOld]) assert.equal(existsSync(path(name)), false)
    assert.equal(readFileSync(join(outcome.backup, old), 'utf8'), oldContents)
    assert.equal(readFileSync(path(service), 'utf8'), serviceContents)
    assert.equal(statSync(stamp(timer)).mtimeMs, statSync(stamp(old)).mtimeMs)
    assert.equal((await scheduler.list()).length, 2)
  }))

  await testAsync('system service migration restores old schedules after partially enabling successors', () => fixture(async ctx => {
    const { scheduler, path, enabled, faults } = ctx
    const second = 'other.service', secondOld = 'other.timer', secondNew = 'cronly-service-other.timer'
    writeFileSync(path(second), serviceContents)
    writeFileSync(path(secondOld), oldContents.replaceAll(service, second))
    enabled.add(secondOld)
    faults.enable = secondNew
    await assert.rejects(scheduler.migrate([old, secondOld]), /partial enable failed/)
    assert.deepEqual([...enabled], [old, secondOld])
    assert.equal(readFileSync(path(old), 'utf8'), oldContents)
    for (const name of [timer, secondNew]) assert.equal(existsSync(path(name)), false)
    assert.deepEqual(await scheduler.list(), [])
  }))

  await testAsync('system service migration rejects duplicate, foreign or disabled timers before writing', () => fixture(async ctx => {
    const { scheduler, path, enabled, faults } = ctx
    await assert.rejects(scheduler.migrate([]), /unique timer names/)
    await assert.rejects(scheduler.migrate([old, old]), /unique timer names/)
    await assert.rejects(scheduler.migrate([timer]), /already belongs/)
    await assert.rejects(scheduler.migrate([service]), /existing .timer/)
    await assert.rejects(scheduler.add(spec), /already has timer/)
    faults.foreign = 'foreign.timer'
    await assert.rejects(scheduler.migrate([old]), /foreign.timer/)
    faults.foreign = ''
    faults.backup = spec.calendar[0]
    await assert.rejects(scheduler.migrate([old]), /calendar invalid/)
    faults.backup = ''
    enabled.delete(old)
    await assert.rejects(scheduler.migrate([old]), /enabled, active local timer/)
    assert.equal(existsSync(path(timer)), false)
  }))

  await testAsync('system service detects foreign files and a nonconforming timer before applying', () => fixture(async ctx => {
    const { scheduler, path, stamp, faults, enabled } = ctx
    mkdirSync(path(timer))
    await assert.rejects(scheduler.migrate([old]), /regular file/)
    rmSync(path(timer), { recursive: true })
    writeFileSync(path(timer), 'foreign definition')
    await assert.rejects(scheduler.migrate([old]), /already exists/)
    rmSync(path(timer))
    rmSync(path(old))
    faults.properties = name => name === old
      ? { LoadState: 'loaded', FragmentPath: path(old), UnitFileState: 'enabled', ActiveState: 'active' }
      : undefined
    await assert.rejects(scheduler.migrate([old]), /file is missing/)
    faults.properties = undefined
    writeFileSync(path(old), oldContents)
    faults.beforeDisable = () => writeFileSync(stamp(timer), 'concurrent file')
    await assert.rejects(scheduler.migrate([old]), /EEXIST/)
    assert.deepEqual([...enabled], [old])
    assert.equal(readFileSync(stamp(timer), 'utf8'), 'concurrent file')
  }))

  await testAsync('system service refuses to restore old timers when a live successor cannot be disabled', () => fixture(async ctx => {
    const { scheduler, path, enabled, faults } = ctx
    faults.enable = timer
    faults.disable = timer
    await assert.rejects(scheduler.migrate([old]), /rollback failed:.*disable failed.*originals:/)
    assert.deepEqual([...enabled], [timer])
    assert.equal(existsSync(path(old)), false)
  }))

  await testAsync('system service rolls back when systemd reports conflicting or broken definitions', () => fixture(async ctx => {
    const { scheduler, path, enabled, faults } = ctx
    faults.properties = (name, _loaded, active) => name === timer && active ? { DropInPaths: '/foreign' } : undefined
    await assert.rejects(scheduler.migrate([old]), /Cannot verify the new timer/)
    assert.deepEqual([...enabled], [old])
    faults.properties = (name, loaded) => (name === old && !loaded) ? { LoadState: 'loaded' } : undefined
    await assert.rejects(scheduler.migrate([old]), /Old timer is still loaded/)
    assert.deepEqual([...enabled], [old])
    assert.equal(existsSync(path(old)), true)
  }))

  await testAsync('system service reports incomplete cleanup when an add fails without an old timer', () => fixture(async ctx => {
    const { scheduler, faults } = ctx
    faults.enable = timer
    faults.disable = timer
    await assert.rejects(scheduler.add(spec), /rollback failed:.*disable failed$/)
  }, { existing: false }))

  await testAsync('repeating add updates a migrated timer in place and skips an identical schedule', () => fixture(async ctx => {
    const { scheduler, path, stamp, calls, enabled, faults } = ctx
    writeFileSync(path(old), oldContents.replace('AccuracySec=', 'OnCalendar=weekly\nAccuracySec='))
    await scheduler.migrate([old])
    chmodSync(path(timer), 0o640)
    const lastTrigger = statSync(stamp(timer)).mtimeMs
    const schedule = { service, calendar: ['*-*-* 03:00:00 Asia/Seoul'] }
    const expected = { ...spec, ...schedule }
    calls.length = 0
    const result = await scheduler.add(schedule)
    assert.deepEqual(result, { timers: [{ ...expected, timer }], backup: null })
    assert.equal(readFileSync(path(timer), 'utf8'), buildServiceTimer(expected))
    assert.equal(statSync(path(timer)).mode & 0o777, 0o640)
    assert.equal(statSync(stamp(timer)).mtimeMs, lastTrigger)
    assert.equal(readFileSync(path(service), 'utf8'), serviceContents)
    assert.deepEqual([...enabled], [timer])
    const changes = () => calls.filter(([verb]) => verb !== 'show')
    assert.deepEqual(changes(), [['daemon-reload'], ['restart', '--', timer]])

    const inode = statSync(path(timer)).ino
    calls.length = 0
    assert.deepEqual(await scheduler.add(schedule), result)
    assert.equal(statSync(path(timer)).ino, inode)
    assert.deepEqual(changes(), [])

    faults.properties = name => name === timer ? { NeedDaemonReload: 'yes' } : undefined
    await scheduler.add(schedule)
    assert.deepEqual(changes(), [['daemon-reload'], ['restart', '--', timer]])
  }))

  await testAsync('service add preserves omitted options and the stopped state through the CLI', () => fixture(async ctx => {
    const { scheduler, path, enabled, calls, faults } = ctx
    const add = flags => systemServiceCommand(['add', service], flags, {
      scheduler, platform: 'linux', userId: 0, print() {},
    })
    const read = () => parseServiceTimer(readFileSync(path(timer), 'utf8'), service)
    await add({ 'on-calendar': 'daily' })
    assert.deepEqual(read(), { service, calendar: ['daily'], accuracy: '1s', persistent: true })
    await add({ 'on-calendar': 'weekly', accuracy: '7min', persistent: 'false' })
    assert.deepEqual(read(), { service, calendar: ['weekly'], accuracy: '7min', persistent: false })

    faults.properties = name => name === timer ? { ActiveState: 'inactive' } : undefined
    calls.length = 0
    await add({ 'on-calendar': 'monthly' })
    assert.deepEqual(read(), { service, calendar: ['monthly'], accuracy: '7min', persistent: false })
    assert.deepEqual(calls.filter(([verb]) => verb !== 'show'), [['daemon-reload']])
    assert.deepEqual([...enabled], [timer])
  }, { existing: false }))

  await testAsync('daily shorthand reschedules the same timer as a full service name and native calendar', () => fixture(async ctx => {
    const { scheduler, path, calls, enabled } = ctx
    const output = []
    function cli(...argv) {
      const { args, flags } = parseArgv(['node', 'cronly', 'service', ...argv])
      return systemServiceCommand(args, flags, {
        scheduler, platform: 'linux', userId: 0, print: value => output.push(value), write: value => output.push(value),
      })
    }
    await cli('add', service, '--on-calendar', '*-*-* 02:00:00', '--accuracy', '10s', '--persistent', 'false')
    await cli('add', 'example', '--daily', '03:00')
    assert.deepEqual(parseServiceTimer(readFileSync(path(timer), 'utf8'), service), {
      service, calendar: ['*-*-* 03:00:00'], accuracy: '10s', persistent: false,
    })
    assert.deepEqual([...enabled], [timer])

    const inode = statSync(path(timer)).ino
    calls.length = 0
    await cli('add', 'example', '--daily=03:00')
    await cli('add', service, '--on-calendar', '*-*-* 03:00:00')
    assert.equal(statSync(path(timer)).ino, inode)
    assert.deepEqual(calls.filter(([verb]) => verb !== 'show'), [])

    await cli('run', 'example')
    assert.deepEqual(calls.at(-1), ['start', '--', service])
    await cli('logs', 'example', '--tail', '2')
    assert.equal(output.at(-1), 'Service complete\n')
    await cli('remove', 'example')
    assert.equal(existsSync(path(timer)), false)
  }, { existing: false }))

  await testAsync('daily scheduling validates the clock, conflicts and service names before dispatch', async () => {
    const saved = []
    const add = (name, flags) => systemServiceCommand(['add', name], flags, {
      platform: 'linux', userId: 0, scheduler: { add: spec => saved.push(spec) }, print() {},
    })
    await assert.rejects(add('example', {}), /--daily HH:MM/)
    for (const daily of [true, '']) await assert.rejects(add('example', { daily }), /--daily/)
    for (const daily of ['3:00', '24:00', '12:60', '03:00 UTC']) await assert.rejects(add('example', { daily }), /HH:MM/)
    await assert.rejects(add('example', { daily: '03:00', 'on-calendar': 'weekly' }), /--daily, --on-calendar/)
    for (const name of ['example.timer', 'example.socket', 'worker@', '../other', '', undefined]) {
      await assert.rejects(add(name, { daily: '00:00' }), /Expected a service name/)
    }
    assert.deepEqual(saved, [])

    await add('report.v2@west.eu', { daily: '00:00' })
    await add('report.v2@west.eu.service', { daily: '23:59' })
    assert.deepEqual(saved.map(spec => [spec.service, spec.calendar]), [
      ['report.v2@west.eu.service', ['*-*-* 00:00:00']], ['report.v2@west.eu.service', ['*-*-* 23:59:00']],
    ])
  })

  await testAsync('rescheduling rejects modified timers, overrides and conflicting triggers before writing', () => fixture(async ctx => {
    const { scheduler, path, calls, faults } = ctx
    await scheduler.add(spec)
    const original = buildServiceTimer(spec)
    const next = { service, calendar: ['daily'] }
    calls.length = 0
    writeFileSync(path(timer), original + '# edited by operator\n')
    await assert.rejects(scheduler.add(next), /not the Cronly definition/)
    assert.equal(readFileSync(path(timer), 'utf8'), original + '# edited by operator\n')
    writeFileSync(path(timer), original)
    faults.properties = name => name === timer ? { DropInPaths: '/foreign' } : undefined
    await assert.rejects(scheduler.add(next), /foreign definition/)
    faults.properties = undefined
    faults.foreign = 'foreign.timer'
    await assert.rejects(scheduler.add(next), /foreign.timer/)
    assert.equal(readFileSync(path(timer), 'utf8'), original)
    assert.deepEqual(calls.filter(([verb]) => verb !== 'show'), [])
  }, { existing: false }))

  await testAsync('concurrent schedule updates inherit the latest settings under the service lock', () => fixture(async ctx => {
    const { scheduler, path, enabled } = ctx
    await scheduler.add({ service, calendar: ['daily'] })
    await Promise.all([
      scheduler.add({ service, calendar: ['weekly'], accuracy: '8s' }),
      scheduler.add({ service, calendar: ['monthly'], persistent: false }),
    ])
    const saved = parseServiceTimer(readFileSync(path(timer), 'utf8'), service)
    assert.ok(['weekly', 'monthly'].includes(saved.calendar[0]))
    assert.equal(saved.accuracy, '8s')
    assert.equal(saved.persistent, false)
    assert.deepEqual([...enabled], [timer])
  }, { existing: false }))

  await testAsync('rescheduling restores the previous timer on verification, reload and restart failures', () => fixture(async ctx => {
    const { scheduler, path, stamp, calls, enabled, faults } = ctx
    await scheduler.migrate([old])
    const original = readFileSync(path(timer), 'utf8')
    const lastTrigger = statSync(stamp(timer)).mtimeMs
    const next = { service, calendar: ['weekly'] }
    faults.verify = true
    calls.length = 0
    await assert.rejects(scheduler.add(next), /timer verification failed/)
    assert.deepEqual(calls.filter(([verb]) => verb !== 'show'), [])
    assert.equal(readFileSync(path(timer), 'utf8'), original)
    faults.verify = false
    faults.properties = name => name === timer && readFileSync(path(timer), 'utf8').includes('OnCalendar=weekly')
      ? { LoadState: 'error' } : undefined
    await assert.rejects(scheduler.add(next), /could not be loaded/)
    assert.equal(readFileSync(path(timer), 'utf8'), original)
    faults.properties = undefined
    faults.reload = 1
    await assert.rejects(scheduler.add(next), /reload failed/)
    assert.equal(readFileSync(path(timer), 'utf8'), original)
    faults.restart = 1
    calls.length = 0
    await assert.rejects(scheduler.add(next), /restart failed/)
    assert.deepEqual(calls.filter(([verb]) => verb === 'restart'), [['restart', '--', timer], ['restart', '--', timer]])
    assert.equal(readFileSync(path(timer), 'utf8'), original)
    assert.deepEqual([...enabled], [timer])
    assert.equal(statSync(stamp(timer)).mtimeMs, lastTrigger)
    faults.reload = 2
    await assert.rejects(scheduler.add(next), /reload failed; rollback failed: systemctl: reload failed/)
    assert.equal(readFileSync(path(timer), 'utf8'), original)
    await scheduler.add(next)
    assert.deepEqual((await scheduler.list())[0].calendar, next.calendar)
  }))

  await testAsync('system service CLI dispatch checks OS and privileges and formats the results', async () => {
    const cli = fileURLToPath(new URL('../bin/cronly.mjs', import.meta.url))
    const help = spawnSync(process.execPath, [cli, 'service', '--help'], { encoding: 'utf8' })
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /service add NAME --daily HH:MM/)
    assert.match(help.stdout, /cronly service migrate/)
    const overview = spawnSync(process.execPath, [cli, 'service', '--lang', 'ko'], { encoding: 'utf8' })
    assert.equal(overview.status, 0, overview.stderr)
    assert.equal(overview.stdout, help.stdout)
    const unexpected = spawnSync(process.execPath, [cli, 'service', '--dry-run'], { encoding: 'utf8' })
    assert.equal(unexpected.status, 1)
    const invalid = spawnSync(process.execPath, [cli, 'service', 'invalid'], { encoding: 'utf8' })
    assert.equal(invalid.status, 1)
    assert.match(invalid.stderr, /Invalid service command/)

    const calls = [], output = []
    const invoke = (args, flags = {}, extra = {}) => {
      const scheduler = Object.fromEntries(['add', 'migrate', 'list', 'run', 'logs', 'remove'].map(action => [
        action, async (...args) => { calls.push([action, ...args]); return action === 'logs' ? 'one log\n' : args },
      ]))
      return systemServiceCommand(args, flags, {
        scheduler, platform: 'linux', userId: 0, print: value => output.push(JSON.parse(value)),
        write: value => output.push(value), ...extra,
      })
    }
    await assert.rejects(invoke(['list'], { unknown: true }), /Unexpected/)
    await assert.rejects(invoke(['list', service]), /Invalid number/)
    await assert.rejects(invoke(['migrate']), /Invalid number/)
    await assert.rejects(invoke(['list'], {}, { platform: 'darwin' }), /only on Linux/)
    await assert.rejects(invoke(['migrate', old], { 'dry-run': 'true' }), /does not accept/)
    await assert.rejects(invoke(['add', service], {}, { userId: 1001 }), /require root/)
    await assert.rejects(invoke(['migrate', old], {}, { userId: 1001 }), /require root/)
    await assert.rejects(invoke(['add', service], { persistent: 'maybe' }), /Persistent/)
    await invoke(['add', service], { 'on-calendar': 'daily', persistent: 'false' })
    await invoke(['add', service], { 'on-calendar': 'hourly', accuracy: '10s' })
    await invoke(['migrate', old], { 'dry-run': true }, { userId: 1001 })
    await invoke(['list'], { lang: 'ko' })
    await invoke(['run', service])
    await invoke(['logs', service], { tail: '5' })
    await invoke(['remove', service])
    assert.deepEqual(calls, [
      ['add', { service, calendar: ['daily'], accuracy: undefined, persistent: false }],
      ['add', { service, calendar: ['hourly'], accuracy: '10s' }],
      ['migrate', [old], { dryRun: true }], ['list'], ['run', service], ['logs', service, '5'], ['remove', service],
    ])
    assert.equal(output.at(-1), 'one log\n')
  })

  await testAsync('system service removal reports a timer timestamp it cannot clean up', () => fixture(async ctx => {
    const { scheduler, path, stamp, enabled } = ctx
    await scheduler.add(spec)
    mkdirSync(stamp(timer))
    await assert.rejects(scheduler.remove(service), error => ['EISDIR', 'EPERM'].includes(error.code))
    assert.deepEqual([...enabled], [])
    assert.equal(existsSync(path(timer)), false)
    assert.equal(readFileSync(path(service), 'utf8'), serviceContents)
  }, { existing: false }))

  await testAsync('system service can add, start, read namespace logs and remove only its own timer', () => fixture(async ctx => {
    const { scheduler, path, stamp, enabled, faults, journals } = ctx
    await assert.rejects(scheduler.add({ ...spec, service: 'missing.service' }), /existing system service/)
    for (const action of ['run', 'monitor', 'logs', 'remove']) await assert.rejects(scheduler[action](service), /No Cronly timer/)
    writeFileSync(stamp(timer), '')
    await assert.rejects(scheduler.add(spec), /obsolete timer timestamp/)
    rmSync(stamp(timer))
    const result = await scheduler.add(spec)
    assert.equal(result.backup, null)
    assert.equal(result.timers[0].timer, timer)
    assert.equal((await scheduler.list())[0].next, 'next')
    await scheduler.run(service)
    await scheduler.run(service, true)
    assert.equal((await (await scheduler.monitor(service)).status()).state, 'unknown')
    const output = []
    const terminal = { state: 'failed', runId: 'attempt', exitCode: 7, signal: null }
    const api = { monitor: async () => ({ start: async () => async () => terminal, status: async () => terminal }), run: scheduler.run }
    const invoke = (action, flags) => systemServiceCommand([action, 'example'], flags, { platform: 'linux', scheduler: api, print: value => output.push(JSON.parse(value)) })
    assert.equal(await invoke('run', { wait: true }), 7)
    await invoke('status', { json: true })
    assert.deepEqual(output[0], output[1])
    assert.equal(await invoke('run', { json: true }), 0)
    assert.equal(output[2].state, 'requested')
    assert.equal(await scheduler.logs(service), 'Service complete\n')
    await scheduler.logs(service, '9')
    assert.deepEqual(journals[1], ['--no-pager', '--unit=example.service', '--namespace=example-journal', '--lines=9'])
    await assert.rejects(scheduler.logs(service, 0), /positive number/)
    const data = readFileSync(path(timer), 'utf8')
    writeFileSync(path(timer), data + '# modified\n')
    await assert.rejects(scheduler.remove(service), /not the Cronly definition/)
    writeFileSync(path(timer), data)
    faults.properties = name => name === timer ? { DropInPaths: '/foreign' } : undefined
    await assert.rejects(scheduler.remove(service), /foreign definition/)
    faults.properties = undefined
    faults.namespace = ''
    await scheduler.logs(service)
    assert.deepEqual(journals[2], ['--no-pager', '--unit=example.service'])
    faults.reload = 1
    await assert.rejects(scheduler.remove(service), /reload failed/)
    assert.ok(enabled.has(timer))
    await scheduler.remove(service)
    assert.deepEqual([...enabled], [])
    assert.equal(existsSync(path(timer)), false)
    assert.equal(readFileSync(path(service), 'utf8'), serviceContents)
  }, { existing: false }))
}
