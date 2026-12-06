import { lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join } from 'path'
import { createInterface } from 'readline'
import { fileURLToPath } from 'url'
import { commandError } from './cli.mjs'
import { t } from './i18n.mjs'
import { getCronlyHome, isSameFile } from './job.mjs'
import { withCrontabLock } from './lock.mjs'
import { runCommand } from './native-scheduler.mjs'

const manifest = fileURLToPath(new URL('../package.json', import.meta.url))
const { name, version: currentVersion } = JSON.parse(readFileSync(manifest, 'utf8'))
export { currentVersion }
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

function versionParts(version) {
  const match = typeof version === 'string' && versionPattern.exec(version)
  if (!match || match[4]?.split('.').some(id => /^0\d+$/.test(id))) {
    throw new Error(t('update.invalid_version'))
  }
  return { core: match.slice(1, 4), pre: match[4]?.split('.') }
}

function compareParts(left, right) {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const a = left[i]
    const b = right[i]
    if (a === b) continue
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1
    if (aNumeric && a.length !== b.length) return a.length - b.length
    return a < b ? -1 : 1
  }
  return left.length - right.length
}

export function compareVersions(left, right) {
  const a = versionParts(left)
  const b = versionParts(right)
  const core = compareParts(a.core, b.core)
  if (core) return core
  if (a.pre && b.pre) return compareParts(a.pre, b.pre)
  return Number(!a.pre) - Number(!b.pre)
}

// One terminal claims the local calendar day, even if several commands finish at once.
export function claimUpdateDay(directory, now = new Date()) {
  const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    writeFileSync(join(directory, day), '', { flag: 'wx', mode: 0o600 })
    for (const entry of readdirSync(directory)) {
      if (entry < day && /^\d{4}-\d{2}-\d{2}$/.test(entry)) unlinkSync(join(directory, entry))
    }
    return true
  } catch {
    return false
  }
}

// Windows ships npm as a batch file. Only fixed arguments and a validated
// package version reach cmd.exe. Run outside the caller's project on all platforms.
export function npmInvocation(args, platform = process.platform) {
  return platform === 'win32' ? ['cmd.exe', ['/d', '/c', 'npm.cmd', ...args]] : ['npm', args]
}

async function npm(args, { prefix, trackProcess } = {}) {
  const [file, argv] = npmInvocation(args)
  // Pin the confirmed destination without interpolating a prefix path into cmd.exe.
  const env = prefix ? { ...process.env, NPM_CONFIG_PREFIX: prefix, npm_config_prefix: prefix } : process.env
  const result = await runCommand(file, argv, {
    cwd: homedir(), env, windowsHide: true, trackProcess, input: '', timeout: trackProcess ? 0 : 5000,
  })
  if (!result.ok) throw new Error(result.detail)
  return result.output.trim()
}

async function confirmUpdate(input, output) {
  const lines = createInterface({ input, output })
  try {
    const answer = await new Promise(resolve => {
      lines.once('close', () => resolve(''))
      lines.question(t('update.confirm') + ' ', resolve)
    })
    return answer.trim().toLowerCase() === 'y'
  } finally {
    lines.close()
  }
}

export async function offerUpdate(latestVersion, print, { packageFile = manifest, input = process.stdin, output = process.stderr } = {}) {
  const prefix = await npm(['prefix', '--global'])
  const destination = join(await npm(['root', '--global'], { prefix }), name)
  if (!isSameFile(destination, dirname(packageFile)) || lstatSync(destination).isSymbolicLink()) {
    print(t('update.other_install'))
    return
  }
  if (!await confirmUpdate(input, output)) return

  try {
    // The lock lives next to the package so all terminals updating this prefix share it.
    await withCrontabLock(async trackProcess => {
      const installedVersion = () => JSON.parse(readFileSync(packageFile, 'utf8')).version
      const installed = installedVersion()
      if (compareVersions(latestVersion, installed) <= 0) {
        print(t('update.current', { currentVersion: installed, latestVersion }))
        return
      }
      print(t('update.installing', { latestVersion }))
      await npm(['install', '--global', name + '@' + latestVersion, '--no-audit', '--no-fund'], { prefix, trackProcess })
      const version = installedVersion()
      if (version !== latestVersion) throw new Error(t('update.unexpected_version', { version }))
      print(t('update.installed', { latestVersion }))
    }, { lockPath: join(dirname(destination), '.cronly-update.lock'), busyKey: 'update.busy' })
  } catch (error) {
    throw commandError('UPDATE_INSTALL_FAILED', t('update.install_failed', { detail: error.message }))
  }
}

export async function updateCronly({ automatic = false, json = false } = {}) {
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY && !process.env.CI)
  if (automatic && (!interactive || process.env.CRONLY_NO_UPDATE_CHECK === '1')) return
  if (interactive && !json) {
    const firstToday = claimUpdateDay(join(getCronlyHome(), 'update-checks'))
    if (automatic && !firstToday) return
  }

  let latestVersion
  let updateAvailable
  try {
    latestVersion = JSON.parse(await npm(['view', name + '@latest', 'version', '--json', '--global', '--prefer-online', '--fetch-retries=0', '--fetch-timeout=3000']))
    updateAvailable = compareVersions(latestVersion, currentVersion) > 0
  } catch (error) {
    if (automatic) return
    throw commandError('UPDATE_CHECK_FAILED', t('update.check_failed', { detail: error.message }))
  }

  if (json) {
    console.log(JSON.stringify({ currentVersion, latestVersion, updateAvailable }))
    return
  }
  const print = automatic ? console.error : console.log
  if (!updateAvailable) {
    if (!automatic) print(t('update.current', { currentVersion, latestVersion }))
    return
  }
  print(t('update.available', { currentVersion, latestVersion }))
  if (interactive) await offerUpdate(latestVersion, print)
}

export async function dailyUpdate() {
  try {
    await updateCronly({ automatic: true })
  } catch (error) {
    // A failed optional installation cannot change the result of a completed job command.
    console.error(error.message)
  }
}
