import assert from 'assert/strict'
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, join } from 'path'
import { PassThrough, Readable } from 'stream'
import { fileURLToPath } from 'url'
import { claimUpdateDay, compareVersions, currentVersion, npmInvocation, offerUpdate } from '../lib/update.mjs'

const cli = fileURLToPath(new URL('../bin/cronly.mjs', import.meta.url))
const npmFixture = fileURLToPath(new URL('./helpers/update-npm.cjs', import.meta.url))

export async function testUpdates({ test, testAsync }) {
  test('Updates respect SemVer precedence and reject malformed registry versions', () => {
    const ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.2', '1.0.0-alpha.10', '1.0.0-alpha.beta',
      '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.10.0', '2.0.0']
    for (const [i, version] of ordered.entries()) {
      for (const [j, other] of ordered.entries()) {
        assert.equal(Math.sign(compareVersions(version, other)), Math.sign(i - j))
      }
    }
    assert.equal(compareVersions('1.0.0+build.1', '1.0.0+another'), 0)
    for (const invalid of [null, ['1.0.0'], '1', '01.2.3', '1.0.0-01', '1.0.0+bad!', '1.0.0 & whoami']) {
      assert.throws(() => compareVersions(invalid, '1.0.0'))
    }
    assert.deepEqual(npmInvocation(['root'], 'win32'), ['cmd.exe', ['/d', '/c', 'npm.cmd', 'root']])
  })

  const dir = mkdtempSync(join(tmpdir(), 'cronly-update-test-'))
  const root = join(dir, 'global modules')
  const bin = join(dir, 'bin')
  const planFile = join(dir, 'npm-plan.json')
  const packageDir = join(root, '@fureweb', 'cronly')
  const packageFile = join(packageDir, 'package.json')
  const cache = join(dir, 'home')
  const log = join(dir, 'calls')
  const shim = join(dir, 'tty.cjs')
  const latest = '99.10.0'
  const plan = values => writeFileSync(planFile, JSON.stringify({ prefix: dir, root, latest, log, ...values }))
  const calls = () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  const saveVersion = version => writeFileSync(packageFile, JSON.stringify({ name: '@fureweb/cronly', version }))
  const env = { PATH: bin + delimiter + process.env.PATH, CRONLY_TEST_NPM_PLAN: planFile,
    CRONLY_TEST_NODE: process.execPath, CRONLY_TEST_NPM: npmFixture }
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  const run = (args, { tty = false, input = '', ...extra } = {}) => spawnSync(process.execPath,
    [...(tty ? ['--require', shim] : []), cli, ...args], {
      input, encoding: 'utf8', timeout: 12000, env: { ...process.env, CI: '', CRONLY_NO_UPDATE_CHECK: '',
        CRONLY_HOME: cache, CRONLY_LANG: 'en', CRONLY_BACKEND: process.platform === 'win32' ? 'windows' : 'cron', ...extra },
    })
  try {
    mkdirSync(bin)
    mkdirSync(packageDir, { recursive: true })
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\nexec "$CRONLY_TEST_NODE" "$CRONLY_TEST_NPM" "$@"\n', { mode: 0o755 })
    writeFileSync(join(bin, 'npm.cmd'), '@"%CRONLY_TEST_NODE%" "%CRONLY_TEST_NPM%" %*\r\n')
    writeFileSync(join(bin, 'crontab'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    writeFileSync(shim, "for (const stream of [process.stdin, process.stdout, process.stderr]) Object.defineProperty(stream, 'isTTY', {value:true})\n")
    Object.assign(process.env, env)
    plan({})
    writeFileSync(log, '')

    test('Only one automatic check claims a calendar day and old dates are pruned', () => {
      const stamps = join(dir, 'days')
      assert.ok(claimUpdateDay(stamps, new Date(2026, 0, 31, 23)))
      assert.equal(claimUpdateDay(stamps, new Date(2026, 0, 31, 23, 59)), false)
      writeFileSync(join(stamps, 'notes'), '')
      assert.ok(claimUpdateDay(stamps, new Date(2026, 1, 1, 0)))
      assert.deepEqual(readdirSync(stamps).sort(), ['2026-02-01', 'notes'])
      assert.equal(claimUpdateDay(log), false)
    })

    test('The update CLI checks npm in a pipe or JSON mode and never consumes piped approval', () => {
      const result = run(['update', '--json'], { tty: true, input: 'y\n' })
      assert.equal(result.status, 0, result.stderr)
      assert.deepEqual(JSON.parse(result.stdout), { currentVersion, latestVersion: latest, updateAvailable: true })
      assert.equal(result.stderr, '')
      assert.match(run(['update'], { input: 'y\n' }).stdout, /99\.10\.0 is available/)
      assert.match(run(['update'], { tty: true, CI: 'true', input: 'y\n' }).stdout, /99\.10\.0 is available/)
      assert.deepEqual(calls().map(args => args[0]), ['view', 'view', 'view'])
      assert.equal(existsSync(cache), false)
      assert.equal(run(['update', '--yes']).status, 1)
      assert.equal(run(['update', 'name']).status, 1)
      assert.equal(run(['update', '--json=false']).status, 1)
      plan({ latest: currentVersion })
      assert.match(run(['update']).stdout, /Current version/)
      plan({ latest: '1.0.0' })
      assert.equal(JSON.parse(run(['update', '--json']).stdout).updateAvailable, false)
      plan({ latest: 'invalid' })
      assert.equal(JSON.parse(run(['update', '--json']).stderr).error.code, 'UPDATE_CHECK_FAILED')
      plan({ fail: 'view' })
      assert.match(run(['update']).stderr, /Could not check/)
    })

    test('Normal commands check once per day only in human terminals and preserve their results', () => {
      writeFileSync(log, '')
      plan({})
      for (const [args, opts] of [[[], {}], [[], { tty: true, CI: '1' }], [[], { tty: true, CRONLY_NO_UPDATE_CHECK: '1' }],
        [['--version'], { tty: true }], [['--help'], { tty: true }], [['list', '--json'], { tty: true }]]) {
        assert.equal(run(args, opts).status, 0)
      }
      assert.equal(calls().length, 0)
      const first = run(['list'], { tty: true })
      assert.equal(first.status, 0, first.stderr)
      assert.match(first.stderr, /99\.10\.0 is available/)
      assert.ok(!first.stdout.includes(latest))
      assert.match(first.stderr, /package manager/)
      assert.equal(run([], { tty: true }).stderr, '')
      assert.deepEqual(calls().map(args => args[0]), ['view', 'prefix', 'root'])
      const manual = run(['update'], { tty: true, input: 'y\n' })
      assert.match(manual.stdout, /package manager/)
      assert.equal(calls().filter(args => args[0] === 'view').length, 2)
      for (const [values, message] of [[{ latest: currentVersion }, ''], [{ fail: 'view' }, ''], [{ fail: 'root', error: 'bad prefix' }, 'bad prefix']]) {
        plan(values)
        rmSync(cache, { recursive: true })
        const result = run([], { tty: true })
        assert.equal(result.status, 0, result.stderr)
        assert.equal(result.stderr.trim().split('\n').pop(), message)
      }
      plan({})
      const noNpm = run(['update'], { PATH: bin + '/missing' })
      assert.equal(noNpm.status, 1)
      assert.match(noNpm.stderr, /Could not check/)
    })

    await testAsync('Only an explicit Y updates the active global copy to the displayed version', async () => {
      const output = new PassThrough()
      const messages = []
      const offer = (answer, file = packageFile) => offerUpdate(latest, message => messages.push(message),
        { packageFile: file, input: Readable.from(answer), output })
      plan({})
      writeFileSync(log, '')
      saveVersion('1.0.0')
      for (const reply of [[], ['\n'], ['n\n'], ['yes\n']]) await offer(reply)
      assert.ok(calls().every(args => ['prefix', 'root'].includes(args[0])))
      await offer([' Y \n'])
      assert.match(messages.pop(), /Updated Cronly to 99\.10\.0/)
      assert.deepEqual(calls().find(args => args[0] === 'install'),
        ['install', '--global', '@fureweb/cronly@99.10.0', '--no-audit', '--no-fund'])
      await offer(['y\n'])
      assert.match(messages.pop(), /Current version/)
      assert.equal(calls().filter(args => args[0] === 'install').length, 1)
      saveVersion('1.0.0')
      writeFileSync(log, '')
      await Promise.all([offer(['y\n']), offer(['y\n'])])
      assert.equal(calls().filter(args => args[0] === 'install').length, 1)
      assert.equal(JSON.parse(readFileSync(packageFile, 'utf8')).version, latest)
      saveVersion('1.0.0')
      plan({ fail: 'install', error: 'permission denied' })
      await assert.rejects(offer(['y\n']), error => error.code === 'UPDATE_INSTALL_FAILED' && error.message.includes('permission denied'))
      plan({ dryRun: true })
      await assert.rejects(offer(['y\n']), /Installed version after npm finished: 1.0.0/)
      const linkedRoot = join(dir, 'linked')
      mkdirSync(join(linkedRoot, '@fureweb'), { recursive: true })
      symlinkSync(packageDir, join(linkedRoot, '@fureweb', 'cronly'), 'junction')
      plan({ root: linkedRoot })
      await offer(['y\n'])
      assert.match(messages.pop(), /package manager/)
    })
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(dir, { recursive: true, force: true })
  }
}
