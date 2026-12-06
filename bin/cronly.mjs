#!/usr/bin/env node

import { BOOLEAN_FLAGS, parseArgv } from '../lib/cli.mjs'
import { normalizeLocale, detectLocale, setLocale, t, getUsage } from '../lib/i18n.mjs'
import { resolveSchedule } from '../lib/schedule.mjs'
import { add, list, remove, print, doctor, run, logs, status } from '../lib/commands.mjs'
import { serviceUsage, systemServiceCommand } from '../lib/system-service.mjs'
import { currentVersion, dailyUpdate, updateCronly } from '../lib/update.mjs'

const { command, args, flags } = parseArgv(process.argv)

const machineOutput = flags.json !== undefined || flags.wait === true || command === 'status' || command === 'service' && args[0] === 'status'

function fail(message, code = 'INVALID_ARGUMENT') {
  console.error(machineOutput ? JSON.stringify({ error: { code, message } }) : message)
  process.exit(1)
}

function isMissingValue(value) {
  return value === true || value === ''
}

// ── validate --lang (must error before anything else) ──────────────────────

if (flags.lang !== undefined) {
  if (isMissingValue(flags.lang)) {
    fail(t('errors.missing_value', { flag: '--lang' }))
  }
  if (!normalizeLocale(flags.lang)) {
    fail(t('errors.invalid_lang', { lang: flags.lang }))
  }
}

// ── --version / -v ─────────────────────────────────────────────────────────

if (flags.version) {
  console.log(currentVersion)
  process.exit(0)
}

// ── detect and set locale ──────────────────────────────────────────────────

setLocale(detectLocale(flags))

// ── --help ─────────────────────────────────────────────────────────────────

if (flags.help) {
  console.log(command === 'service' ? serviceUsage : getUsage())
  process.exit(0)
}

// ── no command ─────────────────────────────────────────────────────────────

if (!command) {
  const knownGlobal = new Set(['help', 'version', 'lang'])
  const unknownFlags = Object.keys(flags).filter((f) => !knownGlobal.has(f))
  if (unknownFlags.length > 0) {
    if (machineOutput) fail(t('errors.unknown_option', { flags: unknownFlags.map(f => '--' + f).join(', ') }))
    console.error(t('errors.unknown_option', { flags: unknownFlags.map((f) => `--${f}`).join(', ') }))
    console.error('')
    console.error(getUsage())
    process.exit(1)
  }
  console.log(getUsage())
  await dailyUpdate()
  process.exit(0)
}

// ── unknown flag detection ──────────────────────────────────────────────────

const targetFlags = new Set(['id', 'name', 'lang', 'help', 'version'])
const KNOWN_FLAGS = {
  add: new Set([
    'schedule', 'daily', 'every-hours', 'every-minutes',
    'weekly', 'days', 'weekdays', 'weekends', 'reboot',
    'at', 'runtime', 'name', 'lang', 'help', 'version',
  ]),
  remove: targetFlags,
  run: new Set([...targetFlags, 'wait', 'json', 'timeout']),
  status: new Set([...targetFlags, 'json']),
  logs: new Set([...targetFlags, 'tail']),
  list: new Set(['lang', 'help', 'version', 'json']),
  print: new Set(['lang', 'help', 'version']),
  doctor: new Set(['lang', 'help', 'version']),
  update: new Set(['lang', 'help', 'version', 'json']),
}

const EXPECTED_ARGS = { add: 1, remove: 1, run: 1, status: 1, logs: 1, list: 0, print: 0, doctor: 0, update: 0 }

function rejectUnknownFlags(cmd, flags) {
  const known = KNOWN_FLAGS[cmd]
  const unknown = Object.keys(flags).filter((f) => !known.has(f))
  if (unknown.length > 0) {
    fail(t('errors.unknown_option', { flags: unknown.map((f) => `--${f}`).join(', ') }))
  }
}

function rejectBadValues(flags) {
  for (const [key, value] of Object.entries(flags)) {
    let message = null
    if (BOOLEAN_FLAGS.has(key)) {
      if (value !== true) message = 'errors.unexpected_value'
    } else if (isMissingValue(value)) {
      message = 'errors.missing_value'
    }
    if (message) {
      fail(t(message, { flag: `--${key}` }))
    }
  }
}

function rejectExtraArgs(cmd, args) {
  const max = EXPECTED_ARGS[cmd]
  if (max !== undefined && args.length > max) {
    const extra = args.slice(max).join(', ')
    fail(t('errors.extra_args', { command: cmd, extra }))
  }
}

// ── command dispatch ───────────────────────────────────────────────────────

try {
  switch (command) {
    case 'update':
      rejectUnknownFlags(command, flags)
      rejectBadValues(flags)
      rejectExtraArgs(command, args)
      await updateCronly({ json: flags.json })
      break
    case 'service':
      process.exitCode = (await systemServiceCommand(args, flags)) ?? 0
      break
    case 'add': {
      rejectUnknownFlags('add', flags)
      rejectBadValues(flags)
      rejectExtraArgs('add', args)
      const result = resolveSchedule(flags)
      if (result.error) {
        fail(t(`schedule.${result.error.code}`, result.error))
      }
      await add(args[0], { schedule: result.cron, runtime: flags.runtime, name: flags.name })
      break
    }
    case 'list':
      rejectUnknownFlags('list', flags)
      rejectBadValues(flags)
      rejectExtraArgs('list', args)
      await list(flags.json)
      break
    case 'remove':
    case 'run':
    case 'status':
    case 'logs': {
      rejectUnknownFlags(command, flags)
      rejectBadValues(flags)
      rejectExtraArgs(command, args)
      const target = { id: flags.id, name: flags.name }
      if (command === 'run') process.exitCode = await run(args[0], { ...target, wait: flags.wait, json: flags.json, timeout: flags.timeout })
      else if (command === 'status') await status(args[0], target)
      else if (command === 'logs') await logs(args[0], { ...target, tail: flags.tail })
      else await remove(args[0], target)
      break
    }
    case 'print':
      rejectUnknownFlags('print', flags)
      rejectBadValues(flags)
      rejectExtraArgs('print', args)
      await print()
      break
    case 'doctor':
      rejectUnknownFlags('doctor', flags)
      rejectBadValues(flags)
      rejectExtraArgs('doctor', args)
      if (!(await doctor())) process.exitCode = 1
      break
    default:
      if (machineOutput) fail(t('errors.unknown_command', { command }))
      console.error(t('errors.unknown_command', { command }))
      console.log(getUsage())
      process.exit(1)
  }
  if (!machineOutput && command !== 'service' && command !== 'update' && !process.exitCode) {
    await dailyUpdate()
  }
} catch (err) {
  fail(t('errors.runtime', { message: err.message }), err.code ?? 'COMMAND_FAILED')
}
