import assert from 'assert/strict'
import { result, reportRun, waitForRun, waitOptions } from '../lib/run-result.mjs'
import { systemdRuns, systemdRunState } from '../lib/systemd-run.mjs'

const first = 'a'.repeat(32), second = 'b'.repeat(32), third = 'c'.repeat(32)
const name = 'backup.service'
const unit = {
  Id: name, LoadState: 'loaded', Type: 'oneshot', ActiveState: 'inactive', SubState: 'dead', Job: '',
  InvocationID: first, ExecMainStartTimestampMonotonic: '123', ExecMainExitTimestampMonotonic: '456',
  ExecMainCode: '1', ExecMainStatus: '0', Result: 'success',
}

function manager(scope = '--system') {
  const state = { unit: { ...unit }, count: 10, journal: '', reply: 'o "/org/freedesktop/systemd1/job/55"', logQueries: [] }
  state.monitor = systemdRuns(name, scope, async (binary, args) => {
    if (binary === 'busctl') {
      assert.deepEqual(args.slice(-3), ['ss', name, 'fail'])
      return state.reply
    }
    if (binary === 'journalctl') {
      assert.ok(args.includes('JOB_ID=55'))
      state.logQueries.push(args)
      if (state.journal instanceof Error) throw state.journal
      return state.journal
    }
    assert.equal(args[0], scope)
    return args.includes('--property=NInstalledJobs') ? state.count === null ? '' : 'NInstalledJobs=' + state.count :
      Object.entries(state.unit).map(([k, v]) => k + '=' + v).join('\n')
  })
  return state
}

export async function testRunResults({ test, testAsync }) {
  test('run options validate before dispatch and keep exit codes portable', () => {
    for (const f of [{ json: 'true' }, { wait: 'false' }, { timeout: '1' }, { wait: true, timeout: 0 }, { wait: true, timeout: '86401' }]) {
      assert.throws(() => waitOptions(f), { code: 'INVALID_ARGUMENT' })
    }
    assert.equal(waitOptions({}), undefined)
    assert.equal(waitOptions({ wait: true }), 60000)
    assert.equal(waitOptions({ wait: true, timeout: '86400' }), 86400000)
    for (const [state, code, expected] of [['succeeded', 0, 0], ['failed', 7, 7], ['failed', 0, 1], ['failed', 259, 1], ['unknown', null, 1], ['timeout', null, 124]]) {
      assert.equal(reportRun('test', 'id', result(state, first, code), json => assert.equal(JSON.parse(json).exitCode, code)), expected)
    }
  })
  await testAsync('waiting times out without polling again or starting another job', async () => {
    const states = [result('requested'), result('running', first), result('succeeded', first, 0)]
    assert.deepEqual(await waitForRun(() => states.shift(), 2000), result('succeeded', first, 0))
    assert.deepEqual(await waitForRun(() => result('requested'), 0), result('timeout'))
    await assert.rejects(waitForRun(() => { throw new Error('scheduler disconnected') }, 1000), /disconnected/)
    let finish, reads = 0
    const slow = waitForRun(() => { reads++; return new Promise(resolve => { finish = resolve }) }, 1)
    assert.deepEqual(await slow, result('timeout'))
    finish(result('running', second))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(reads, 1)
  })
  test('systemd distinguishes a process exit, signal, incomplete startup and unit failure', () => {
    const status = overrides => systemdRunState({ ...unit, ...overrides })
    for (const id of ['', '0'.repeat(32), 'invalid']) assert.deepEqual(status({ InvocationID: id }), result('unknown'))
    assert.deepEqual(status({}), result('succeeded', first, 0))
    assert.deepEqual(status({ ActiveState: 'active', SubState: 'exited', ExecMainStatus: '7' }), result('succeeded', first, 7))
    assert.deepEqual(status({ ActiveState: 'activating' }), result('running', first))
    assert.deepEqual(status({ Result: 'signal', ExecMainCode: '2', ExecMainStatus: '15' }), result('failed', first, null, 15))
    assert.deepEqual(status({ Result: 'resources', ExecMainStartTimestampMonotonic: '0' }), result('failed', first))
    assert.deepEqual(status({ ExecMainExitTimestampMonotonic: '100' }), result('unknown', first))
    assert.deepEqual(status({ InactiveExitTimestampMonotonic: '999' }), result('unknown', first))
    assert.deepEqual(status({ ExecMainStatus: '' }), result('unknown', first))
    assert.deepEqual(status({ Result: '' }), result('unknown', first))
    assert.deepEqual(status({ ExecMainCode: '2', ExecMainStatus: '15' }), result('succeeded', first, null, 15))
  })
  await testAsync('systemd links a live job or a fast unambiguous completion to its native invocation', async () => {
    const m = manager()
    assert.deepEqual(await m.monitor.status(), result('succeeded', first, 0))
    const live = await m.monitor.start()
    assert.deepEqual(await live(), result('requested'))
    m.unit = { ...unit, InvocationID: second, Job: '55', ActiveState: 'activating' }
    assert.deepEqual(await live(), result('running', second))
    m.unit = { ...unit, InvocationID: second, ExecMainStatus: '7', Result: 'exit-code' }
    assert.deepEqual(await live(), result('failed', second, 7))
    const fast = await m.monitor.start()
    m.unit = { ...unit, InvocationID: third }
    m.count++
    assert.deepEqual(await fast(), result('succeeded', third, 0))
    assert.deepEqual(await live(), result('unknown', second))
  })
  await testAsync('systemd queries the trusted manager journal when concurrent jobs defeat fast-run correlation', async () => {
    for (const scope of ['--system', '--user']) {
      const m = manager(scope)
      m.count = null
      const observe = await m.monitor.start()
      m.unit.InvocationID = second
      m.journal = new Error('access denied')
      assert.deepEqual(await observe(), result('unknown'))
      m.journal = 'invalid json'
      assert.deepEqual(await observe(), result('unknown'))
      const field = scope === '--user' ? 'USER_INVOCATION_ID' : 'INVOCATION_ID'
      m.journal = '{}\n' + JSON.stringify({ [field]: second })
      assert.deepEqual(await observe(), result('succeeded', second, 0))
      const racing = await m.monitor.start()
      m.journal = JSON.stringify({ [field]: third })
      assert.deepEqual(await racing(), result('requested', third))
      m.unit.InvocationID = third
      assert.deepEqual(await racing(), result('succeeded', third, 0))
      assert.ok(m.logQueries[0].includes(scope === '--user' ? '_SYSTEMD_USER_UNIT=init.scope' : '_PID=1'))
    }
  })
  await testAsync('systemd refuses active, queued, missing and non-oneshot services before dispatch', async () => {
    const m = manager()
    for (const changes of [{ ActiveState: 'active' }, { Job: '51' }]) {
      m.unit = { ...unit, ...changes }
      await assert.rejects(m.monitor.start(), { code: 'ALREADY_RUNNING' })
    }
    m.unit = { ...unit, Type: 'simple' }
    await assert.rejects(m.monitor.start(), { code: 'UNSUPPORTED_SERVICE_TYPE' })
    for (const changes of [{ Id: 'other.service' }, { LoadState: 'not-found' }]) {
      m.unit = { ...unit, ...changes }
      await assert.rejects(m.monitor.status(), { code: 'NOT_LOADED' })
    }
    m.unit = { ...unit }
    m.reply = ''
    await assert.rejects(m.monitor.start(), { code: 'RESULT_UNAVAILABLE' })
  })
}
