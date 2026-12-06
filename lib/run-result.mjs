import { performance } from 'perf_hooks'
import { commandError } from './cli.mjs'
import { t } from './i18n.mjs'

export function result(state, runId = null, exitCode = null, signal = null) {
  return { state, runId, exitCode, signal }
}

export function waitOptions(flags) {
  for (const flag of ['json', 'wait']) {
    if (flags[flag] !== undefined && flags[flag] !== true) throw commandError('INVALID_ARGUMENT', t('errors.unexpected_value', { flag: '--' + flag }))
  }
  if (flags.timeout !== undefined && (!flags.wait || !/^[1-9]\d{0,4}$/.test(flags.timeout) || Number(flags.timeout) > 86400)) {
    throw commandError('INVALID_ARGUMENT', t('run.invalid_timeout'))
  }
  return flags.wait ? Number(flags.timeout ?? 60) * 1000 : undefined
}

export async function beginWait(monitor, timeoutMs) {
  const deadline = performance.now() + timeoutMs
  const observe = await monitor.start(timeoutMs)
  return () => waitForRun(observe, Math.max(0, deadline - performance.now()))
}

export function waitForRun(observe, timeoutMs) {
  return new Promise((resolve, reject) => {
    let current = result('requested')
    let stopped = false
    let poll
    const timer = setTimeout(() => finish(resolve, result('timeout', current.runId)), timeoutMs)

    function finish(settle, value) {
      stopped = true
      clearTimeout(timer)
      clearTimeout(poll)
      settle(value)
    }

    async function check() {
      try {
        current = await observe()
        if (stopped) return
        if (current.state === 'running' || current.state === 'requested') poll = setTimeout(check, 250)
        else finish(resolve, current)
      } catch (error) { finish(reject, error) }
    }
    check()
  })
}

export function reportRun(backend, target, current, print = console.log) {
  print(JSON.stringify({ schemaVersion: 1, backend, target, ...current }))
  if (current.state === 'timeout') return 124
  if (current.state === 'failed') return current.exitCode > 0 && current.exitCode < 256 ? current.exitCode : 1
  return current.state === 'unknown' ? 1 : 0
}
