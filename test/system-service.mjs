import assert from 'assert/strict'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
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

  await testAsync('system service CLI dispatch checks OS and privileges and formats the results', async () => {
    const cli = fileURLToPath(new URL('../bin/cronly.mjs', import.meta.url))
    const help = spawnSync(process.execPath, [cli, 'service', '--help'], { encoding: 'utf8' })
    assert.equal(help.status, 0, help.stderr)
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
      ['add', { service, calendar: ['daily'], accuracy: '1s', persistent: false }],
      ['add', { service, calendar: ['hourly'], accuracy: '10s', persistent: true }],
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
    for (const action of ['run', 'logs', 'remove']) await assert.rejects(scheduler[action](service), /No Cronly timer/)
    writeFileSync(stamp(timer), '')
    await assert.rejects(scheduler.add(spec), /obsolete timer timestamp/)
    rmSync(stamp(timer))
    const result = await scheduler.add(spec)
    assert.equal(result.backup, null)
    assert.equal(result.timers[0].timer, timer)
    assert.equal((await scheduler.list())[0].next, 'next')
    await scheduler.run(service)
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
