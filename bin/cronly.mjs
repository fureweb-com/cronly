#!/usr/bin/env node

import { createRequire } from 'module'
import { BOOLEAN_FLAGS, parseArgv } from '../lib/cli.mjs'
import { normalizeLocale, detectLocale, setLocale, t, getUsage } from '../lib/i18n.mjs'
import { resolveSchedule } from '../lib/schedule.mjs'
import { add, list, remove, print, doctor, run, logs } from '../lib/commands.mjs'
import { serviceUsage, systemServiceCommand } from '../lib/system-service.mjs'

const { command, args, flags } = parseArgv(process.argv)

function isMissingValue(value) {
  return value === true || value === ''
}

// ── validate --lang (must error before anything else) ──────────────────────

if (flags.lang !== undefined) {
  if (isMissingValue(flags.lang)) {
    console.error(t('errors.missing_value', { flag: '--lang' }))
    process.exit(1)
  }
  if (!normalizeLocale(flags.lang)) {
    console.error(t('errors.invalid_lang', { lang: flags.lang }))
    process.exit(1)
  }
}

// ── --version / -v ─────────────────────────────────────────────────────────

if (flags.version) {
  const require = createRequire(import.meta.url)
  const { version } = require('../package.json')
  console.log(version)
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
    console.error(t('errors.unknown_option', { flags: unknownFlags.map((f) => `--${f}`).join(', ') }))
    console.error('')
    console.error(getUsage())
    process.exit(1)
  }
  console.log(getUsage())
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
  run: targetFlags,
  logs: new Set([...targetFlags, 'tail']),
  list: new Set(['lang', 'help', 'version']),
  print: new Set(['lang', 'help', 'version']),
  doctor: new Set(['lang', 'help', 'version']),
}

const EXPECTED_ARGS = { add: 1, remove: 1, run: 1, logs: 1, list: 0, print: 0, doctor: 0 }

function rejectUnknownFlags(cmd, flags) {
  const known = KNOWN_FLAGS[cmd]
  const unknown = Object.keys(flags).filter((f) => !known.has(f))
  if (unknown.length > 0) {
    console.error(t('errors.unknown_option', { flags: unknown.map((f) => `--${f}`).join(', ') }))
    process.exit(1)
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
      console.error(t(message, { flag: `--${key}` }))
      process.exit(1)
    }
  }
}

function rejectExtraArgs(cmd, args) {
  const max = EXPECTED_ARGS[cmd]
  if (max !== undefined && args.length > max) {
    const extra = args.slice(max).join(', ')
    console.error(t('errors.extra_args', { command: cmd, extra }))
    process.exit(1)
  }
}

// ── command dispatch ───────────────────────────────────────────────────────

try {
  switch (command) {
    case 'service':
      await systemServiceCommand(args, flags)
      break
    case 'add': {
      rejectUnknownFlags('add', flags)
      rejectBadValues(flags)
      rejectExtraArgs('add', args)
      const result = resolveSchedule(flags)
      if (result.error) {
        console.error(t(`schedule.${result.error.code}`, result.error))
        process.exit(1)
      }
      await add(args[0], { schedule: result.cron, runtime: flags.runtime, name: flags.name })
      break
    }
    case 'list':
      rejectUnknownFlags('list', flags)
      rejectBadValues(flags)
      rejectExtraArgs('list', args)
      await list()
      break
    case 'remove':
    case 'run':
    case 'logs': {
      rejectUnknownFlags(command, flags)
      rejectBadValues(flags)
      rejectExtraArgs(command, args)
      const target = { id: flags.id, name: flags.name }
      if (command === 'run') process.exitCode = await run(args[0], target)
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
      console.error(t('errors.unknown_command', { command }))
      console.log(getUsage())
      process.exit(1)
  }
} catch (err) {
  console.error(t('errors.runtime', { message: err.message }))
  process.exit(1)
}
