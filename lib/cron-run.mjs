import { spawn } from 'child_process'
import { once } from 'events'
import { closeSync, openSync } from 'fs'
import { constants, homedir } from 'os'
import { randomBytes } from 'crypto'
import { result } from './run-result.mjs'
import { splitCommandWords } from './entry.mjs'
import { t } from './i18n.mjs'

// Cron has no run-now API. Recognize the argv, cd, PATH and redirections
// written by Cronly (including older layouts) and start the script directly.
function start(job, machine) {
  const words = splitCommandWords(job.command)
  let logPath
  if (words[words.length - 3] === '>>' && words[words.length - 1] === '2>&1') {
    logPath = words.splice(-3)[1]
  }
  if (words[0] === '{' && words.slice(-2).join(' ') === '; }') {
    words.shift()
    words.splice(-2)
  }
  let cwd = homedir()
  if (words[0] === 'cd' && words[2] === '&&') cwd = words.splice(0, 3)[1]
  const env = { ...process.env }
  if (words[0]?.startsWith('PATH=')) env.PATH = words.shift().slice(5)
  if (words.length > 2 || words[words.length - 1] !== job.path) throw new Error(t('run.cron_layout'))
  const log = logPath ? openSync(logPath, 'a') : undefined
  try {
    const output = log ?? (machine ? 'ignore' : 'inherit')
    return spawn(words[0], words.slice(1), { cwd, env, detached: machine, stdio: ['ignore', output, output] })
  } finally {
    if (log !== undefined) closeSync(log)
  }
}

export async function runCronJob(job) {
  const child = start(job, false)
  console.error(t('run.cron_environment'))
  const [code, signal] = await once(child, 'close')
  if (signal) throw new Error(t('run.signal', { signal }))
  return code
}

export async function cronRunResult(job, timeoutMs) {
  const child = start(job, true)
  const id = randomBytes(16).toString('hex')
  const completed = once(child, 'close').then(([code, signal]) =>
    result(code === 0 ? 'succeeded' : 'failed', id, code, signal ? constants.signals[signal] : null))
  if (timeoutMs === undefined) return completed
  let timer
  try {
    return await Promise.race([completed, new Promise(resolve => {
      timer = setTimeout(() => {
        child.unref()
        resolve(result('timeout', id))
      }, timeoutMs)
    })])
  } finally { clearTimeout(timer) }
}
