export default {
  usage: `Cronly — Schedule scripts easily

Usage:
  cronly add <file> [schedule option] [--runtime <runtime>] [--name <name>]
  cronly list [--json]
  cronly run (<file> | --name <name> | --id <id>) [--wait] [--timeout N] [--json]
  cronly status (<file> | --name <name> | --id <id>) [--json]
  cronly logs (<file> | --name <name> | --id <id>) [--tail N]
  cronly remove <file>
  cronly remove --name <name>
  cronly remove --id <id>
  cronly print
  cronly doctor
  cronly update [--json]

Schedule options (pick one):
  --daily HH:MM              Run at a specific time every day
  --every-hours N            Run every N hours (1, 2, 3, 4, 6, 8, 12)
  --every-minutes N          Run every N minutes (1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30)
  --weekly <day> --at HH:MM  Run on a specific weekday
  --days <d,...> --at HH:MM  Run on specific weekdays
  --weekdays --at HH:MM     Run on weekdays (Mon–Fri)
  --weekends --at HH:MM     Run on weekends (Sat–Sun)
  --reboot                   At systemd user manager startup, macOS registration/login, or next Windows login
  --schedule "<cron>"        Use a cron expression directly

  Weekdays: sun, mon, tue, wed, thu, fri, sat (case-insensitive)
  Time: HH:MM (24-hour, e.g. 09:00, 23:30)

Commands:
  add       Register a script (updates if already registered)
  run       Run a registered job now
  status    Show the latest execution result
  logs      Print the registered job’s log
  list      Show entries managed by this tool
  remove    Remove a job by file, name or ID
  print     Output native scheduler configuration
  doctor    Check the environment and registered entries
  update    Check for a newer Cronly release
  service   Schedule existing Linux services (cronly service --help)

How jobs run:
  Each job runs from its script's directory.
  Output and errors are appended to ~/.cronly/logs/<id>.log (set CRONLY_HOME to change).

Other options:
  --tail N      Print the last N log lines
  --runtime     Specify runtime: node, sh, exec (if omitted: from the extension,
                and for .sh files from the #! line)
                Windows: node, powershell, exec or an installed interpreter.
  --name        Give a schedule a unique name
  --id          Select a job by ID
  --lang        Set output language: en, ko, ja, zh
  --help, -h    Show this help
  --version, -v Show version

Examples:
  cronly add ./daily-report.mjs --daily 08:00
  cronly add ./sync.mjs --every-hours 4
  cronly add ./poll.mjs --every-minutes 10
  cronly add ./notify.mjs --weekdays --at 09:00
  cronly add ./cleanup.mjs --weekly sat --at 00:00
  cronly add ./class.mjs --days mon,wed,fri --at 09:00
  cronly add ./weekend.mjs --weekends --at 10:00
  cronly add ./startup.sh --reboot
  cronly add ./advanced.mjs --schedule "0 */6 * * 1-3"
  cronly list
  cronly remove ./daily-report.mjs
  cronly doctor
`,

  // Cronly updates
  'update.current': ({ currentVersion, latestVersion }) => `Current version: ${currentVersion}. Latest on npm: ${latestVersion}.`,
  'update.available': ({ currentVersion, latestVersion }) => `Cronly ${latestVersion} is available (installed: ${currentVersion}).`,
  'update.confirm': 'Install this update with npm? [y/N]',
  'update.installed': ({ latestVersion }) => `Updated Cronly to ${latestVersion}.`,
  'update.other_install': 'Update this copy with its package manager. Only a global npm installation can be updated here.',
  'update.invalid_version': 'npm returned an invalid package version.',
  'update.installing': ({ latestVersion }) => `Installing Cronly ${latestVersion}…`,
  'update.busy': 'Another Cronly update is in progress. Try again after it finishes.',
  'update.unexpected_version': ({ version }) => `Installed version after npm finished: ${version}.`,
  'update.check_failed': ({ detail }) => `Could not check for a Cronly update: ${detail}`,
  'update.install_failed': ({ detail }) => `Could not install the Cronly update: ${detail}`,

  // Schedule errors
  'service.schedule_required': 'Specify --daily HH:MM or --on-calendar EXPRESSION.',
  'service.invalid_name': 'Expected a service name such as backup or backup.service.',
  'schedule.SCHEDULE_REQUIRED': 'Please specify a schedule. Example: --daily 09:00, --every-hours 4, --schedule "*/5 * * * *"',
  'schedule.SCHEDULE_CONFLICT': ({ detail }) => `Only one schedule option is allowed (${detail})`,
  'schedule.AT_REQUIRED': ({ detail }) => `${detail} requires --at HH:MM. Example: ${detail} --at 09:00`,
  'schedule.AT_FORBIDDEN': ({ detail }) => `${detail} cannot be used with --at.`,
  'schedule.AT_ALONE': '--at cannot be used alone. Use it with a schedule option, e.g. --weekdays --at 09:00',
  'schedule.INVALID_TIME': ({ detail }) => `Invalid time format: ${detail} (HH:MM, 00:00–23:59)`,
  'schedule.INVALID_WEEKDAY': ({ detail }) => `Unrecognized weekday: ${detail} (sun, mon, tue, wed, thu, fri, sat)`,
  'schedule.WEEKDAY_EMPTY': 'Please specify at least one weekday. Example: --days mon,wed,fri',
  'schedule.INVALID_INTERVAL': ({ flag, value, reason, min, max }) => {
    if (reason === 'no_value') return `--${flag} requires a value.`
    if (reason === 'not_integer') return `--${flag} ${value}: must be an integer.`
    return `--${flag} ${value}: out of range (${min}–${max}).`
  },
  'schedule.INTERVAL_HINT': ({ flag, value, hint }) => `--${flag} ${value} is not supported. Use ${hint} instead.`,
  'schedule.UNEVEN_INTERVAL': ({ flag, value, allowed }) => `--${flag} ${value}: cron can't repeat this at even intervals. Use one of ${allowed}, or --schedule for a custom pattern.`,
  'schedule.INVALID_CRON': ({ detail }) => `Invalid cron expression: ${detail}`,
  'schedule.INVALID_CRON_EMPTY': '--schedule requires a cron expression.',
  'schedule.INVALID_CRON_FIELDS': ({ expected, actual }) => `Cron expression requires ${expected} fields, got ${actual}.`,
  'schedule.INVALID_CRON_FIELD': ({ field, value }) => `Invalid cron '${field}' field: ${value}`,

  // Commands — add
  'commands.add.no_file': 'Please specify a file path.',
  'commands.add.no_schedule': 'No schedule specified.',
  'commands.add.file_not_found': ({ path }) => `File not found: ${path}`,
  'commands.add.not_a_file': ({ path }) => `Not a file: ${path}`,
  'commands.add.no_runtime': 'Cannot infer runtime. Use --runtime (node|sh|exec).',
  'commands.add.invalid_runtime': ({ runtime }) => `Invalid runtime: ${runtime}. Use node, sh, exec, or a command name or path without spaces.`,
  'commands.add.runtime_not_found': ({ runtime }) => `Runtime not found: ${runtime}`,
  'commands.add.shebang_runtime_not_found': ({ runtime, path }) => `Runtime not found: ${runtime} (named on the #! line of ${path}). Install it, or choose a runtime with --runtime.`,
  'commands.add.not_executable': ({ path }) => `Not executable: ${path} (--runtime exec needs chmod +x)`,
  'commands.add.created': ({ path, id }) => `Registered: ${path} (id=${id})`,
  'commands.add.updated': ({ path, id }) => `Updated: ${path} (id=${id})`,
  'commands.add.replaced': ({ path, id }) => `  Replaced the entry for the same file: ${path} (id=${id})`,
  'commands.add.log_hint': ({ path }) => `  Log: ${path}`,

  // Commands — list
  'commands.list.empty': 'No managed crontab entries.',

  // Commands — remove
  'job.damaged': ({ id }) => `Cannot use damaged registration ${id}.`,
  'run.invalid_timeout': 'Use --wait with --timeout and specify 1 to 86400 whole seconds.',
  'run.busy': ({ target }) => `${target} is already running or queued.`,
  'run.no_run_id': ({ target }) => `Cannot identify the run for ${target}.`,
  'run.oneshot': ({ target }) => `Waiting requires Type=oneshot for ${target}.`,
  'run.windows_history': 'Enable All Tasks History in Task Scheduler to wait for an action exit code.',
  'run.not_loaded': ({ id }) => `The registered service for ${id} is not loaded from its Cronly definition.`,
  'run.requested': ({ id }) => `Requested a run for ${id}.`,
  'run.cron_environment': `Running locally with the current shell environment. Scheduled cron jobs can have different variables.`,
  'run.cron_layout': `This cron command layout cannot be run directly. Re-register the script with cronly add.`,
  'run.signal': ({ signal }) => `Job stopped by signal ${signal}.`,
  'logs.unconfigured': ({ id }) => `Job ${id} has no registered log.`,
  'logs.invalid_tail': `--tail needs a non-negative whole number of lines.`,
  'logs.empty': ({ path }) => `No log file yet at ${path}.`,
  'job.invalid_name': `Use 1–64 letters, numbers, dots, underscores or hyphens for a name, starting with a letter or number.`,
  'job.conflict': ({ id }) => `Job ID ${id} already belongs to another registration.`,
  'job.name_used': ({ name, path }) => `Job name ${name} is already in use for ${path}.`,
  'job.name_missing': ({ name }) => `No job named ${name}.`,
  'job.ambiguous': ({ ids }) => `Multiple jobs match. Choose --name or --id (${ids}).`,
  'commands.remove.no_target': 'Please specify a file path, --id or --name.',
  'commands.remove.both_targets': 'Specify exactly one file path, --id or --name.',
  'commands.remove.id_not_found': ({ id }) => `Entry not found for id: ${id}`,
  'commands.remove.file_not_found': ({ path }) => `Entry not found for file: ${path}`,
  'commands.remove.done': ({ path, id }) => `Removed: ${path} (id=${id})`,

  // Commands — print
  'commands.print.empty': 'No managed crontab entries.',
  'crontab.waiting_permission': 'Waiting for crontab... If macOS asks for permission, allow it in the dialog (it may be hidden behind other windows).',
  'crontab.permission_denied': 'macOS blocked the crontab change. Allow the permission dialog, or grant Full Disk Access to the app running cronly (System Settings > Privacy & Security > Full Disk Access).',

  // Doctor
  'doctor.node_warning': '  ⚠ Node.js 14.8.0 or higher is required.',
  'doctor.crontab_found': '  crontab command: found',
  'doctor.crontab_missing': '  crontab command: not found',
  'doctor.daemon_running': '  cron daemon: running',
  'doctor.daemon_missing': '  ⚠ cron daemon: not running. Jobs will not start until cron (or crond) is running.',
  'doctor.read_ok': '  crontab read: ok',
  'doctor.read_fail': ({ message }) => `  crontab read: failed (${message})`,
  'doctor.entries': ({ count }) => `  Managed entries: ${count}`,
  'doctor.script_missing': ({ id, path }) => `  ⚠ ${id}: script not found: ${path}`,
  'doctor.runtime_missing': ({ id, path }) => `  ⚠ ${id}: runtime not found: ${path}`,
  'doctor.log_dir_missing': ({ id, path }) => `  ⚠ ${id}: log directory not found: ${path}`,
  'doctor.script_unusable': ({ id, path }) => `  ⚠ ${id}: script must be a readable file (executable for exec): ${path}`,
  'doctor.runtime_unusable': ({ id, path }) => `  ⚠ ${id}: runtime must be an executable file: ${path}`,
  'doctor.log_unwritable': ({ id, path }) => `  ⚠ ${id}: log file or directory is not writable: ${path}`,
  'doctor.duplicate': ({ id, path, other }) => `  ⚠ ${id}: another entry (${other}) points to the same file, so it runs twice: ${path}`,
  'doctor.shebang_ignored': ({ id, shebang }) => `  ${id}: runs with /bin/sh although the script starts with #!${shebang}. Run cronly add again to follow that line.`,
  'doctor.entries_hint': '  Run cronly add again for these scripts, or remove them with cronly remove --id <id>.',
  'doctor.summary_ok': 'All checks passed.',
  'doctor.summary_fail': 'Some checks failed.',

  // Entry
  'crontab.lock_busy': ({ path, pids }) => pids
    ? `Another Cronly command is updating scheduled jobs (process ${pids}). Try again shortly. If that process is neither cronly nor crontab, the lock is stale: delete ${path} and try again.`
    : 'Another Cronly command is updating scheduled jobs. Try again shortly.',
  'crontab.lock_invalid': ({ path }) => `Cannot use scheduler lock; check its owner and contents: ${path}`,

  'entry.newline_path': 'Path cannot contain newline characters. Only paths safe for crontab are supported.',
  'entry.command_too_long': ({ length, max }) => `The cron command is too long (${length} bytes, cron allows ${max}). Move the script to a shorter path.`,

  'backend.launchd_conflict': ({ path }) => `Already registered in launchd: ${path}. Remove it with CRONLY_BACKEND=launchd cronly remove before adding a cron job.`,
  'backend.invalid': ({ backend }) => `Unsupported scheduler: ${backend}. Set CRONLY_BACKEND to systemd, launchd, windows or cron.`,
  'systemd.conflict': ({ path }) => `Already registered in systemd: ${path}. Run CRONLY_BACKEND=systemd cronly remove first.`,
  'systemd.legacy_conflict': ({ path }) => `Still registered in cron: ${path}. Run CRONLY_BACKEND=cron cronly remove first.`,
  'windows.calendar_days': `Choose either a day of the month or a weekday for this Windows schedule.`,
  'windows.trigger_limit': `This schedule exceeds the Windows limit of 48 triggers per task.`,
  'windows.runtime': `Use a .js, .mjs, .cjs, .ps1 or .exe file, or specify an installed interpreter with --runtime.`,
  'windows.failed': ({ message }) => `Windows Task Scheduler: ${message}`,
  'windows.invalid_response': 'Expected a list of changed task IDs from PowerShell.',
  'windows.wsh_blocked': ({ key }) => `Windows Script Host is disabled by ${key}. New Cronly tasks require it. Contact your administrator.`,
  'windows.launcher': ({ path }) => `Missing or changed Windows launcher at ${path}. Inspect or move the changed file, then repeat cronly add.`,
  'windows.invalid': ({ id, nativeName }) => `Cannot manage Windows task ${nativeName}. Inspect its ownership, trigger, action, principal and execution settings in Task Scheduler. For a Cronly-owned task, run cronly remove --id ${id}.`,
  'windows.duplicates': `Multiple Windows tasks refer to this file. Remove the duplicate by ID.`,
  'windows.empty': `No managed Windows tasks.`,
  'windows.unhealthy': ({ id, result }) => `Windows task ${id} is disabled or returned ${result}.`,

  'systemd.empty': `No managed systemd timers.`,
  'systemd.foreign': ({ name }) => `Cannot manage ${name}. Check its unit file and drop-ins with systemctl --user cat ${name}.`,
  'systemd.unavailable': ({ detail }) => `The systemd user manager is unavailable. Use a systemd user session, or set CRONLY_BACKEND=cron if cron is installed. ${detail}`,
  'systemd.load_failed': ({ name, state }) => `systemd could not load ${name} (LoadState=${state}). Check the user journal. If cron is installed, you can set CRONLY_BACKEND=cron.`,
  'systemd.linger': `Linger=no. User timers stop after logout. To run them from boot, use loginctl enable-linger for this account.`,
  'systemd.invalid': ({ id, path, timer }) => `Incomplete or modified unit pair. Run add again or remove --id ${id} to recover a Cronly-owned pair. Inspect ${path} and ${timer} if ownership cannot be verified.`,
  'systemd.rollback': ({ message, rollback }) => `${message}. Restoring the previous timers also failed: ${rollback}`,
  'systemd.unhealthy': ({ id, timer, enabled, result }) => `  ${id}: timer ${timer} (${enabled}), service result: ${result}`,
  'launchd.empty': `No managed launchd jobs.`,
  'launchd.schedule_and': `This day/weekday combination cannot be represented by launchd. Simplify the schedule or use CRONLY_BACKEND=cron.`,
  'launchd.schedule_limit': ({ max }) => `Too many calendar combinations (limit ${max}). Narrow the schedule or use CRONLY_BACKEND=cron.`,
  'launchd.invalid_plist': ({ path }) => `Invalid Cronly LaunchAgent: ${path}`,
  'launchd.invalid_entry': ({ id, path }) => `  ⚠ ${id}: this LaunchAgent was changed or was not written by Cronly, so it is skipped: ${path}. Run cronly add for its script again, or remove it with cronly remove --id ${id}.`,
  'launchd.newer_entry': ({ id, path }) => `  ⚠ ${id}: this LaunchAgent was written by a newer version of Cronly, so it is skipped: ${path}. Upgrade Cronly to manage it.`,
  'launchd.unreadable_entry': ({ path }) => `  ⚠ This LaunchAgent cannot be read, so it is skipped: ${path}. Check its permissions, or delete the file.`,
  'launchd.stray_entry': ({ path }) => `  ⚠ This file is not named like a Cronly LaunchAgent, so it is skipped: ${path}. Delete it if it is a leftover copy.`,
  'launchd.command_failed': ({ command, message }) => `launchctl ${command} failed: ${message}`,
  'launchd.rollback_failed': ({ message, rollback }) => `${message}; could not restore the previous LaunchAgent: ${rollback}`,
  'launchd.legacy_conflict': ({ path }) => `Still registered in cron: ${path}. Remove it with CRONLY_BACKEND=cron cronly remove before adding a LaunchAgent.`,
  'launchd.legacy_hint': ({ count }) => `  Legacy cron jobs: ${count}. Inspect with CRONLY_BACKEND=cron cronly list.`,
  'launchd.orphan_loaded': ({ id }) => `LaunchAgent ${id} is loaded without a matching Cronly file. Unload it before registering again.`,
  'launchd.session_ok': `  launchd login session: available`,
  'launchd.not_loaded': ({ id }) => `  ⚠ ${id}: LaunchAgent is not loaded. Run cronly add again.`,
  'launchd.last_failed': ({ id, code }) => `  ⚠ ${id}: last execution failed (exit ${code}). Check the job log.`,
  'launchd.check_failed': ({ message }) => `  launchd check failed: ${message}`,

  // Errors
  'errors.extra_args': ({ command, extra }) => `Unexpected argument for '${command}': ${extra}`,
  'errors.unknown_option': ({ flags }) => `Unknown option: ${flags}`,
  'errors.missing_value': ({ flag }) => `${flag} requires a value.`,
  'errors.unexpected_value': ({ flag }) => `${flag} does not take a value.`,
  'errors.unknown_command': ({ command }) => `Unknown command: ${command}`,
  'errors.runtime': ({ message }) => `Error: ${message}`,
  'errors.invalid_lang': ({ lang }) => `Unsupported locale: ${lang}. Supported: en, ko, ja, zh`,
}
