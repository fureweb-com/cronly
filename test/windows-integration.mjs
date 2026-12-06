import assert from 'assert/strict'
import { execFileSync, spawnSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { fileURLToPath } from 'url'
import { makeId } from '../lib/entry.mjs'
import { runScheduler } from '../lib/native-scheduler.mjs'
import { readEntries } from '../lib/windows.mjs'
import { testUpdates } from './update.mjs'

if (process.platform !== 'win32') throw new Error('Run this integration test in a Windows login session.')
const check = (_name, run) => run()
await testUpdates({ test: check, testAsync: check })
const dir = mkdtempSync(join(tmpdir(), 'cronly-windows-'))
const file = join(dir, "한글 & '%TEMP%' report.cjs")
const id = makeId(file)
const env = { ...process.env, CRONLY_LANG: 'en', CRONLY_HOME: join(dir, 'logs %TEMP% & 한글') }
delete env.CRONLY_BACKEND
const cli = fileURLToPath(new URL('../bin/cronly.mjs', import.meta.url))
const bridge = readFileSync(new URL('../lib/windows-tasks.ps1', import.meta.url), 'utf8')
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' })
const log = join(env.CRONLY_HOME, 'logs', id + '.log')
const account = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' })
const sid = account.match(/S-1-[0-9-]+/)[0]
const nativeName = jobId => 'Cronly-' + sid + '-' + jobId
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function checkScriptHostPolicy() {
  // Use the real bridge and registry view, with its lookup redirected to a
  // disposable HKCU subkey so the account's actual Script Host policy stays in effect.
  const subkey = 'Software\\Cronly-WSH-test-' + id
  const key = 'HKCU\\' + subkey
  const probeBridge = bridge.replace('SOFTWARE\\Microsoft\\Windows Script Host\\Settings', subkey)
  const probe = (checkScriptHost = true) => {
    const request = JSON.stringify({ op: 'list', checkScriptHost }) + '\n{}'
    const response = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', probeBridge], { input: request, encoding: 'utf8' })
    return JSON.parse(response.split('\n')[0]).blockedBy
  }
  const view = /64/.test(process.env.PROCESSOR_ARCHITEW6432 || process.env.PROCESSOR_ARCHITECTURE) ? '/reg:64' : '/reg:32'
  assert.equal(spawnSync('reg.exe', ['query', key, view]).status, 1)
  assert.equal(probe(), null)
  execFileSync('reg.exe', ['add', key, '/v', 'Enabled', '/t', 'REG_DWORD', '/d', '0', '/f', view])
  try {
    assert.equal(probe().toLowerCase(), ('HKEY_CURRENT_USER\\' + subkey + '\\Enabled').toLowerCase())
    assert.equal(probe(false), null)
    execFileSync('reg.exe', ['add', key, '/v', 'Enabled', '/t', 'REG_DWORD', '/d', '1', '/f', view])
    assert.equal(probe(), null)
  } finally {
    execFileSync('reg.exe', ['delete', key, '/f', view])
  }
}

async function checkRejectedListing() {
  const reason = 'Could not build the verification reply'
  const args = ['-NoProfile', '-NonInteractive', '-Command', bridge]
  const result = await runScheduler('powershell.exe', args, undefined, JSON.stringify({ op: 'list' }), line => {
    assert.ok(JSON.parse(line).entries.some(entry => entry.id === id))
    throw new Error(reason)
  })
  assert.equal(result.ok, false)
  assert.equal(result.detail, reason)
}

let registered = false
try {
  checkScriptHostPolicy()
  writeFileSync(file, "console.log(require('fs').readFileSync('message.txt','utf8')); console.error('stderr works')")
  writeFileSync(join(dir, 'message.txt'), 'scheduled 한글')
  run('add', file, '--reboot')
  registered = true
  await checkRejectedListing()
  assert.match(run('print'), /<LogonTrigger>/)
  assert.ok(run('list').includes(file))
  run('add', file, '--weekdays', '--at', '09:00')
  assert.match(run('print'), /<Monday\s*\/>/)
  run('add', file, '--schedule', '10 9 15 * *')
  assert.match(run('print'), /<ScheduleByMonth>/)
  run('add', file, '--schedule', '10 9 * 1 1')
  assert.match(run('print'), /<ScheduleByMonthDayOfWeek>/)
  run('add', file, '--every-minutes', '1')
  assert.match(run('print'), /<Repetition>/)
  assert.equal(run('list').split(/\r?\n/).filter(line => line.includes(file)).length, 1)
  // Wait for the scheduler itself to launch the registered action.
  const deadline = Date.now() + 100_000
  while (Date.now() < deadline && !(existsSync(log) && readFileSync(log, 'utf8').includes('stderr works'))) {
    await delay(1000)
  }
  if (!existsSync(log)) {
    const details = execFileSync('schtasks.exe', ['/query', '/tn', nativeName(id), '/fo', 'LIST', '/v'], { encoding: 'utf8' })
    assert.fail('No log from the calendar trigger within 100 seconds.\n' + details)
  }
  assert.match(readFileSync(log, 'utf8'), /scheduled 한글\r?\nstderr works/)
  run('doctor')
  run('add', file, '--reboot')
  writeFileSync(file, "console.error('deliberate failure'); process.exitCode=7")
  run('run', '--id', id)
  const checkResult = "$s=New-Object -ComObject Schedule.Service;$s.Connect();$s.GetFolder('\\').GetTask($env:CRONLY_TEST_TASK).LastTaskResult"
  const deadlineForResult = Date.now() + 30000
  let result
  do {
    await delay(250)
    result = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', checkResult], { env: { ...env, CRONLY_TEST_TASK: nativeName(id) }, encoding: 'utf8' }).trim()
  } while (result !== '7' && Date.now() < deadlineForResult)
  assert.equal(result, '7')
  assert.match(run('logs', '--id', id), /deliberate failure/)
  const history = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "(Get-WinEvent -ListLog 'Microsoft-Windows-TaskScheduler/Operational').IsEnabled"], { encoding: 'utf8' }).trim()
  const waited = spawnSync(process.execPath, [cli, 'run', '--id', id, '--wait', '--json'], { env, encoding: 'utf8' })
  if (history === 'True') {
    if (waited.status !== 7) {
      const query = [
        "$name='\\' + $env:CRONLY_TEST_TASK",
        `$xpath="*[EventData[Data[@Name='TaskName']='$name']]"`,
        "Get-WinEvent -LogName 'Microsoft-Windows-TaskScheduler/Operational' -FilterXPath $xpath -MaxEvents 12 | ForEach-Object {",
        '  $fields = foreach ($field in ([xml]$_.ToXml()).Event.EventData.Data) {',
        '    if ($field.Name -in "InstanceId","TaskInstanceId","ResultCode","ErrorValue") { $field.Name + "=" + $field.InnerText }',
        '  }',
        '  [string]$_.Id + " " + ($fields -join " ")',
        '}',
      ].join('\n')
      const events = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], {
        env: { ...env, CRONLY_TEST_TASK: nativeName(id) }, encoding: 'utf8',
      })
      assert.fail([`Expected exit code 7, received ${waited.status}.`, waited.stdout, waited.stderr,
        events.stdout, events.stderr].filter(Boolean).join('\n'))
    }
    const receipt = JSON.parse(waited.stdout)
    assert.ok(receipt.runId)
    assert.equal(receipt.exitCode, 7)
    assert.deepEqual(JSON.parse(run('status', '--id', id)), receipt)

    // Distinct 32-bit process codes can produce the same event as exit code 7.
    for (const code of [0, 0x10007, 0x80004005, 0x80070007]) {
      writeFileSync(file, 'process.exitCode = ' + (code | 0))
      const next = spawnSync(process.execPath, [cli, 'run', '--id', id, '--wait'], { env, encoding: 'utf8' })
      assert.equal(next.status, code === 0 ? 0 : 1, next.stderr || next.stdout)
      const current = JSON.parse(next.stdout)
      assert.equal(current.state, code === 0 ? 'succeeded' : 'failed')
      assert.equal(current.exitCode, code)
      assert.notEqual(current.runId, receipt.runId)
      assert.deepEqual(JSON.parse(run('status', '--id', id)), current)
    }
    const job = (await readEntries()).find(job => job.id === id)
    const input = JSON.stringify({ op: 'runState', id, previousXml: job.entry.xml, instance: receipt.runId })
    const older = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', bridge], { input, encoding: 'utf8' })
    assert.deepEqual(JSON.parse(older), { state: 'failed', runId: receipt.runId, exitCode: null })
  } else {
    assert.equal(waited.status, 1)
    assert.equal(JSON.parse(waited.stderr).error.code, 'HISTORY_DISABLED')
  }
  // Edit our disposable task independently of Cronly, as Task Scheduler's GUI would.
  const changes = [
    '$d.Settings.MultipleInstances=1', '$d.Settings.DisallowStartIfOnBatteries=$true',
    '$d.Settings.StopIfGoingOnBatteries=$true', "$d.Settings.ExecutionTimeLimit='PT1H'",
    "$d.Actions.Item(1).Arguments='changed'",
  ]
  for (const change of changes) {
    const edit = [
      "$ErrorActionPreference='Stop'",
      '$s=New-Object -ComObject Schedule.Service', '$s.Connect()', "$f=$s.GetFolder('\\')",
      '$t=$f.GetTask($env:CRONLY_TEST_TASK)', '$d=$t.Definition',
      '$d.Settings.MultipleInstances=2', '$d.Settings.DisallowStartIfOnBatteries=$false',
      '$d.Settings.StopIfGoingOnBatteries=$false', "$d.Settings.ExecutionTimeLimit='PT0S'", change,
      '$null=$f.RegisterTaskDefinition($t.Name,$d,4,$d.Principal.UserId,$null,3,$null)',
    ].join(';')
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', edit], { env: { ...env, CRONLY_TEST_TASK: nativeName(id) } })
    assert.ok(run('list').includes(nativeName(id)))
    for (const [args, expected] of [
      [['doctor'], 'Cannot manage Windows task ' + nativeName(id)],
      [['run', '--id', id], 'Cannot use damaged registration ' + id],
    ]) {
      const attempt = spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' })
      const message = attempt.stdout + attempt.stderr
      assert.equal(attempt.status, 1, message)
      assert.ok(message.includes(expected), message)
    }
  }
  run('remove', '--id', id)
  registered = false
  assert.ok(!run('list').includes(file))
  const psFile = join(dir, 'hello world.ps1')
  const psName = 'ps-' + id
  const psId = makeId(psFile, psName)
  const psLog = join(env.CRONLY_HOME, 'logs', psId + '.log')
  writeFileSync(psFile, "Write-Output 'PowerShell works'")
  run('add', psFile, '--name', psName, '--reboot')
  try {
    assert.equal(existsSync(psLog), false)
    run('run', '--name', psName)
    const deadline = Date.now() + 30000
    while (Date.now() < deadline && !(existsSync(psLog) && readFileSync(psLog, 'utf8').includes('PowerShell works'))) {
      await delay(250)
    }
    assert.match(run('logs', '--name', psName), /PowerShell works/)
  } finally {
    run('remove', psFile)
  }
  console.log('Windows Task Scheduler registered, updated, ran and removed the job.')
} finally {
  if (registered) run('remove', '--id', id)
  rmSync(dir, { force: true, recursive: true })
}
