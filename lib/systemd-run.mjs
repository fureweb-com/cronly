import { t } from './i18n.mjs'
import { commandError } from './cli.mjs'
import { result } from './run-result.mjs'

const properties = 'Id,LoadState,Type,ActiveState,SubState,Job,InvocationID,Result,InactiveExitTimestampMonotonic,ExecMainStartTimestampMonotonic,ExecMainExitTimestampMonotonic,ExecMainCode,ExecMainStatus'
const invocation = value => /^[0-9a-f]{32}$/.test(value) && !/^0+$/.test(value) ? value : null

export function systemdRunState(unit) {
  const id = invocation(unit.InvocationID)
  if (!id) return result('unknown')
  if (!['inactive', 'failed'].includes(unit.ActiveState) && unit.SubState !== 'exited') return result('running', id)
  const start = Number(unit.ExecMainStartTimestampMonotonic)
  const end = Number(unit.ExecMainExitTimestampMonotonic)
  const finished = start > 0 && end >= start && end >= Number(unit.InactiveExitTimestampMonotonic || 0)
  const status = /^\d+$/.test(unit.ExecMainStatus) ? Number(unit.ExecMainStatus) : null
  const code = finished && unit.ExecMainCode === '1' ? status : null
  const signal = finished && ['2', '3'].includes(unit.ExecMainCode) ? status : null
  if (unit.Result && unit.Result !== 'success') return result('failed', id, code, signal)
  if (unit.Result === 'success' && (code !== null || signal !== null)) return result('succeeded', id, code, signal)
  return result('unknown', id)
}

// A systemd job ID identifies the start request. InvocationID identifies the
// service execution, including a timer-triggered execution of the same unit.
export function systemdRuns(name, scope, execute, trackStart) {
  const manager = 'org.freedesktop.systemd1'
  const ctl = (...args) => execute('systemctl', [scope, '--no-pager', 'show', ...args])
  async function snapshot() {
    const raw = await ctl('--property=' + properties, '--', name)
    const unit = Object.fromEntries(raw.trim().split('\n').map(line => line.split('=')))
    if (unit.Id !== name || unit.LoadState !== 'loaded') throw commandError('NOT_LOADED', t('run.not_loaded', { id: name }))
    return unit
  }
  async function installedJobs() {
    const raw = await ctl('--property=NInstalledJobs')
    const match = /^NInstalledJobs=(\d+)$/m.exec(raw)
    return match ? Number(match[1]) : null
  }
  async function loggedInvocation(job) {
    const filters = scope === '--system' ? ['_PID=1', 'UNIT=' + name] :
      ['_UID=' + process.getuid(), '_SYSTEMD_UNIT=user@' + process.getuid() + '.service', '_SYSTEMD_USER_UNIT=init.scope', '_COMM=systemd', 'USER_UNIT=' + name]
    try {
      const raw = await execute('journalctl', ['--quiet', '--boot', '--no-pager', '--output=json', '--lines=8', 'JOB_ID=' + job, ...filters])
      for (const line of raw.trim().split('\n').filter(Boolean)) {
        const entry = JSON.parse(line)
        const id = invocation(scope === '--system' ? entry.INVOCATION_ID : entry.USER_INVOCATION_ID)
        if (id) return id
      }
    } catch { /* An unprivileged user may have no readable journal. */ }
    return null
  }
  return {
    async status() { return systemdRunState(await snapshot()) },
    async start() {
      const count = await installedJobs()
      const before = await snapshot()
      if (before.Type !== 'oneshot') throw commandError('UNSUPPORTED_SERVICE_TYPE', t('run.oneshot', { target: name }))
      if (!['inactive', 'failed'].includes(before.ActiveState) || before.Job) throw commandError('ALREADY_RUNNING', t('run.busy', { target: name }))
      const reply = await execute('busctl', [scope, 'call', manager, '/org/freedesktop/systemd1', manager + '.Manager', 'StartUnit', 'ss', name, 'fail'], trackStart)
      const match = /^o "\/org\/freedesktop\/systemd1\/job\/(\d+)"$/.exec(reply.trim())
      if (!match) throw commandError('RESULT_UNAVAILABLE', t('run.no_run_id', { target: name }))
      const job = match[1]
      let id = null
      return async () => {
        const unit = await snapshot()
        const current = systemdRunState(unit)
        if (!id) {
          const fresh = current.runId && current.runId !== before.InvocationID
          // A short oneshot can finish before our first read. If exactly one
          // job was installed across both samples, it was our StartUnit job.
          if (fresh && (unit.Job === job || (count !== null && await installedJobs() === count + 1))) id = current.runId
          else {
            id = await loggedInvocation(job)
            // The manager may log the start after we took the unit snapshot.
            if (id && !fresh) return result('requested', id)
          }
          if (!id) return fresh ? result('unknown') : result('requested')
        }
        return id === current.runId ? current : result('unknown', id)
      }
    },
  }
}
