export default {
  usage: `Cronly — 스크립트를 쉽게 예약 실행해요

사용법:
  cronly add <file> [스케줄 옵션] [--runtime <runtime>] [--name <name>]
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

스케줄 옵션 (하나만 사용):
  --daily HH:MM              매일 지정 시각에 실행
  --every-hours N            N시간마다 실행 (1, 2, 3, 4, 6, 8, 12)
  --every-minutes N          N분마다 실행 (1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30)
  --weekly <day> --at HH:MM  매주 특정 요일에 실행
  --days <d,...> --at HH:MM  지정 요일들에 실행
  --weekdays --at HH:MM     평일(월~금)에 실행
  --weekends --at HH:MM     주말(토~일)에 실행
  --reboot                   systemd 사용자 관리자 시작 시, macOS는 등록·로그인 시, Windows는 다음 로그인 시
  --schedule "<cron>"        cron expression 직접 지정

  요일: sun, mon, tue, wed, thu, fri, sat (대소문자 무관)
  시간: HH:MM (24시간제, 예: 09:00, 23:30)

명령어:
  add       스크립트 파일을 예약 등록해요 (이미 있으면 업데이트해요)
  run       등록된 작업을 지금 한 번 실행해요
  status    최근 실행 결과를 조회해요
  logs      등록된 작업의 로그를 출력해요
  list      이 도구가 관리하는 엔트리 목록을 보여줘요
  remove    파일 경로, 이름 또는 ID로 작업을 삭제해요
  print     관리 작업의 스케줄러 설정을 출력해요
  doctor    환경과 등록된 엔트리를 점검해요
  update    Cronly의 새 버전을 확인해요
  service   기존 Linux 서비스를 예약해요 (cronly service --help)

실행 방식:
  각 작업은 스크립트가 있는 디렉터리에서 실행돼요.
  출력과 에러는 ~/.cronly/logs/<id>.log에 쌓여요 (CRONLY_HOME으로 위치를 바꿀 수 있어요).

기타 옵션:
  --tail N      로그의 마지막 N줄을 출력해요
  --runtime     런타임을 지정해요: node, sh, exec (생략하면 확장자로 추론하고,
                .sh 파일은 #! 줄을 따라요)
                Windows에서는 node, powershell, exec 또는 설치한 인터프리터를 사용해요.
  --name        일정에 고유한 이름을 붙여요
  --id          작업 ID로 선택해요
  --lang        출력 언어를 지정해요: en, ko, ja, zh
  --help, -h    이 도움말을 보여줘요
  --version, -v 버전을 표시해요

예시:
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

  'update.current': ({ currentVersion, latestVersion }) => `설치된 버전은 ${currentVersion}, npm 최신 버전은 ${latestVersion}이에요.`,
  'update.available': ({ currentVersion, latestVersion }) => `Cronly ${latestVersion} 버전이 나왔어요. 현재 버전은 ${currentVersion}이에요.`,
  'update.confirm': 'npm으로 업데이트할까요? [y/N]',
  'update.installed': ({ latestVersion }) => `Cronly를 ${latestVersion} 버전으로 업데이트했어요.`,
  'update.other_install': '이 Cronly는 설치할 때 사용한 도구로 업데이트하세요. 여기서 바로 업데이트하려면 npm으로 전역 설치한 Cronly를 실행하세요.',
  'update.invalid_version': 'npm이 올바른 패키지 버전을 반환하지 않았어요.',
  'update.installing': ({ latestVersion }) => `Cronly ${latestVersion} 버전을 설치하고 있어요…`,
  'update.busy': '다른 터미널에서 Cronly를 업데이트하고 있어요. 끝난 뒤 다시 시도하세요.',
  'update.unexpected_version': ({ version }) => `npm 명령 실행 후 설치된 버전은 ${version}이에요.`,
  'update.check_failed': ({ detail }) => `Cronly 업데이트를 확인할 수 없어요. ${detail}`,
  'update.install_failed': ({ detail }) => `Cronly를 업데이트할 수 없어요. ${detail}`,

  'service.schedule_required': '--daily HH:MM 또는 --on-calendar 표현식으로 일정을 지정해 주세요.',
  'service.invalid_name': '서비스 이름을 backup 또는 backup.service처럼 입력해 주세요.',
  'schedule.SCHEDULE_REQUIRED': '스케줄을 지정해 주세요. 예: --daily 09:00, --every-hours 4, --schedule "*/5 * * * *"',
  'schedule.SCHEDULE_CONFLICT': ({ detail }) => `스케줄 옵션은 하나만 쓸 수 있어요 (${detail})`,
  'schedule.AT_REQUIRED': ({ detail }) => `${detail}은(는) --at HH:MM 옵션이 필요해요. 예: ${detail} --at 09:00`,
  'schedule.AT_FORBIDDEN': ({ detail }) => `${detail}에는 --at 옵션을 함께 쓸 수 없어요.`,
  'schedule.AT_ALONE': '--at은 단독으로 쓸 수 없어요. --weekdays --at 09:00처럼 스케줄 옵션과 함께 써 주세요.',
  'schedule.INVALID_TIME': ({ detail }) => `올바른 시간 형식이 아니에요: ${detail} (HH:MM, 00:00~23:59)`,
  'schedule.INVALID_WEEKDAY': ({ detail }) => `인식할 수 없는 요일이에요: ${detail} (sun, mon, tue, wed, thu, fri, sat)`,
  'schedule.WEEKDAY_EMPTY': '요일을 1개 이상 지정해 주세요. 예: --days mon,wed,fri',
  'schedule.INVALID_INTERVAL': ({ flag, value, reason, min, max }) => {
    if (reason === 'no_value') return `--${flag}에 값이 필요해요.`
    if (reason === 'not_integer') return `--${flag} ${value}: 정수가 필요해요.`
    return `--${flag} ${value}: ${min}~${max} 범위여야 해요.`
  },
  'schedule.INTERVAL_HINT': ({ flag, value, hint }) => `--${flag} ${value}은(는) 지원하지 않아요. 대신 ${hint}을(를) 써 주세요.`,
  'schedule.UNEVEN_INTERVAL': ({ flag, value, allowed }) => `--${flag} ${value}: cron으로는 일정한 간격으로 반복할 수 없어요. ${allowed} 중에서 고르거나 --schedule로 직접 지정해 주세요.`,
  'schedule.INVALID_CRON': ({ detail }) => `유효하지 않은 cron 표현식이에요: ${detail}`,
  'schedule.INVALID_CRON_EMPTY': '--schedule에 cron 표현식이 필요해요.',
  'schedule.INVALID_CRON_FIELDS': ({ expected, actual }) => `cron 표현식은 ${expected}개 필드가 필요한데 ${actual}개예요.`,
  'schedule.INVALID_CRON_FIELD': ({ field, value }) => `cron '${field}' 필드가 올바르지 않아요: ${value}`,

  'commands.add.no_file': '파일 경로를 지정해 주세요.',
  'commands.add.no_schedule': '스케줄이 지정되지 않았어요.',
  'commands.add.file_not_found': ({ path }) => `파일이 없어요: ${path}`,
  'commands.add.not_a_file': ({ path }) => `파일이 아니에요: ${path}`,
  'commands.add.no_runtime': '런타임을 추론할 수 없어요. --runtime 옵션을 써 주세요. (node|sh|exec)',
  'commands.add.invalid_runtime': ({ runtime }) => `런타임이 올바르지 않아요: ${runtime}. node, sh, exec 또는 공백 없는 명령 이름이나 경로를 써 주세요.`,
  'commands.add.runtime_not_found': ({ runtime }) => `런타임을 찾을 수 없어요: ${runtime}`,
  'commands.add.shebang_runtime_not_found': ({ runtime, path }) => `런타임을 찾을 수 없어요: ${runtime} (${path}의 #! 줄에 적힌 인터프리터). 설치하거나 --runtime으로 런타임을 지정해 주세요.`,
  'commands.add.not_executable': ({ path }) => `실행 권한이 없어요: ${path} (--runtime exec는 chmod +x가 필요해요)`,
  'commands.add.created': ({ path, id }) => `등록했어요: ${path} (id=${id})`,
  'commands.add.updated': ({ path, id }) => `업데이트했어요: ${path} (id=${id})`,
  'commands.add.replaced': ({ path, id }) => `  같은 파일을 가리키던 엔트리를 대체했어요: ${path} (id=${id})`,
  'commands.add.log_hint': ({ path }) => `  로그: ${path}`,

  'commands.list.empty': '관리 중인 crontab 엔트리가 없어요.',

  'job.damaged': ({ id }) => `손상된 작업 ${id}을 사용할 수 없어요.`,
  'run.invalid_timeout': '--timeout은 --wait와 함께 1–86400 범위의 정수 초로 지정하세요.',
  'run.busy': ({ target }) => `${target} 작업이 이미 실행 중이거나 대기열에 있어요.`,
  'run.no_run_id': ({ target }) => `${target}의 실행 ID를 확인할 수 없어요.`,
  'run.oneshot': ({ target }) => `${target}의 종료를 기다리려면 서비스 유형이 Type=oneshot이어야 해요.`,
  'run.windows_history': '종료 코드를 확인하려면 작업 스케줄러에서 모든 작업 기록 사용을 켜세요.',
  'run.not_loaded': ({ id }) => `스케줄러에 Cronly가 등록한 ${id} 작업이 로드되어 있지 않아요.`,
  'run.requested': ({ id }) => `작업 ${id}의 실행을 요청했어요.`,
  'run.cron_environment': `현재 셸 환경에서 직접 실행해요. cron이 예약 실행할 때는 환경 변수가 다를 수 있어요.`,
  'run.cron_layout': `이 cron 명령 형식은 직접 실행할 수 없어요. cronly add로 스크립트를 다시 등록해 주세요.`,
  'run.signal': ({ signal }) => `작업이 ${signal} 신호로 종료됐어요.`,
  'logs.unconfigured': ({ id }) => `작업 ${id}에 등록된 로그 경로가 없어요.`,
  'logs.invalid_tail': `--tail에는 0 이상의 정수 줄 수를 입력해 주세요.`,
  'logs.empty': ({ path }) => `아직 로그 파일이 없어요: ${path}`,
  'job.invalid_name': `이름은 문자나 숫자로 시작하는 1~64자의 문자, 숫자, 점, 밑줄, 하이픈으로 지정해 주세요.`,
  'job.conflict': ({ id }) => `작업 ID ${id}은 다른 예약이 사용 중이에요.`,
  'job.name_used': ({ name, path }) => `작업 이름 ${name}은 이미 ${path}에서 사용 중이에요.`,
  'job.name_missing': ({ name }) => `이름이 ${name}인 작업이 없어요.`,
  'job.ambiguous': ({ ids }) => `여러 작업이 일치해요. --name 또는 --id로 하나를 지정해 주세요 (${ids}).`,
  'commands.remove.no_target': '파일 경로, --id 또는 --name을 지정해 주세요.',
  'commands.remove.both_targets': '파일 경로, --id, --name 중 하나만 지정해 주세요.',
  'commands.remove.id_not_found': ({ id }) => `해당 id의 엔트리를 찾을 수 없어요: ${id}`,
  'commands.remove.file_not_found': ({ path }) => `해당 파일의 엔트리를 찾을 수 없어요: ${path}`,
  'commands.remove.done': ({ path, id }) => `삭제했어요: ${path} (id=${id})`,

  'commands.print.empty': '관리 중인 crontab 엔트리가 없어요.',
  'crontab.waiting_permission': 'crontab 응답을 기다리는 중이에요... macOS 권한 창이 떴다면 허용해 주세요 (다른 창 뒤에 가려져 있을 수 있어요).',
  'crontab.permission_denied': 'macOS가 crontab 변경을 막았어요. 권한 창에서 허용하거나, cronly를 실행하는 앱에 전체 디스크 접근 권한을 주세요 (시스템 설정 > 개인정보 보호 및 보안 > 전체 디스크 접근 권한).',

  'doctor.node_warning': '  ⚠ Node.js 14.8.0 이상이 필요해요.',
  'doctor.crontab_found': '  crontab 명령: 있어요',
  'doctor.crontab_missing': '  crontab 명령: 없어요',
  'doctor.daemon_running': '  cron 데몬: 실행 중이에요',
  'doctor.daemon_missing': '  ⚠ cron 데몬: 실행 중이 아니에요. cron(또는 crond)을 실행해야 작업이 시작돼요.',
  'doctor.read_ok': '  crontab 읽기: 성공했어요',
  'doctor.read_fail': ({ message }) => `  crontab 읽기: 실패했어요 (${message})`,
  'doctor.entries': ({ count }) => `  관리 중인 엔트리: ${count}개`,
  'doctor.script_missing': ({ id, path }) => `  ⚠ ${id}: 스크립트가 없어요: ${path}`,
  'doctor.runtime_missing': ({ id, path }) => `  ⚠ ${id}: 런타임이 없어요: ${path}`,
  'doctor.log_dir_missing': ({ id, path }) => `  ⚠ ${id}: 로그 디렉터리가 없어요: ${path}`,
  'doctor.script_unusable': ({ id, path }) => `  ⚠ ${id}: 스크립트 파일을 읽을 수 없거나 실행 권한이 없어요: ${path}`,
  'doctor.runtime_unusable': ({ id, path }) => `  ⚠ ${id}: 런타임 파일을 실행할 수 없어요: ${path}`,
  'doctor.log_unwritable': ({ id, path }) => `  ⚠ ${id}: 로그 파일 또는 디렉터리에 쓸 수 없어요: ${path}`,
  'doctor.duplicate': ({ id, path, other }) => `  ⚠ ${id}: 같은 파일을 가리키는 엔트리(${other})가 또 있어서 두 번 실행돼요: ${path}`,
  'doctor.shebang_ignored': ({ id, shebang }) => `  ${id}: 스크립트의 첫 줄은 #!${shebang} 이지만 /bin/sh로 실행돼요. cronly add로 다시 등록하면 그 줄을 따라요.`,
  'doctor.entries_hint': '  해당 스크립트를 cronly add로 다시 등록하거나 cronly remove --id <id>로 삭제해 주세요.',
  'doctor.summary_ok': '모든 점검을 통과했어요.',
  'doctor.summary_fail': '일부 항목에 문제가 있어요.',

  'crontab.lock_busy': ({ path, pids }) => pids
    ? `다른 Cronly 명령이 예약 작업을 변경 중이에요 (프로세스 ${pids}). 잠시 후 다시 시도해 주세요. 그 프로세스가 cronly도 crontab도 아니라면 남겨진 잠금이니, ${path} 디렉터리를 삭제한 뒤 다시 시도해 주세요.`
    : '다른 Cronly 명령이 예약 작업을 변경 중이에요. 잠시 후 다시 시도해 주세요.',
  'crontab.lock_invalid': ({ path }) => `예약 작업 잠금의 소유자와 내용을 확인해 주세요: ${path}`,

  'entry.newline_path': '경로에 줄바꿈 문자를 포함할 수 없어요. crontab에 안전하게 기록할 수 있는 경로만 지원해요.',
  'entry.command_too_long': ({ length, max }) => `cron 명령이 너무 길어요 (${length}바이트, cron 허용치 ${max}바이트). 스크립트를 더 짧은 경로로 옮겨 주세요.`,

  'backend.launchd_conflict': ({ path }) => `launchd에 등록된 작업이에요: ${path}. CRONLY_BACKEND=launchd cronly remove로 삭제한 뒤 cron에 등록해 주세요.`,
  'backend.invalid': ({ backend }) => `지원하지 않는 스케줄러예요: ${backend}. CRONLY_BACKEND에 systemd, launchd, windows, cron 중 하나를 지정해 주세요.`,
  'systemd.conflict': ({ path }) => `systemd에 이미 등록된 파일이에요: ${path}. 먼저 CRONLY_BACKEND=systemd cronly remove로 삭제해 주세요.`,
  'systemd.legacy_conflict': ({ path }) => `cron에 이미 등록된 파일이에요: ${path}. 먼저 CRONLY_BACKEND=cron cronly remove로 삭제해 주세요.`,
  'windows.calendar_days': `Windows 일정은 날짜와 요일 중 하나로 제한해 주세요.`,
  'windows.trigger_limit': `이 일정은 Windows 작업당 트리거 한도인 48개를 초과해요.`,
  'windows.runtime': `.js, .mjs, .cjs, .ps1, .exe 파일을 사용하거나 --runtime으로 설치된 인터프리터를 지정해 주세요.`,
  'windows.failed': ({ message }) => `Windows 작업 스케줄러 오류: ${message}`,
  'windows.invalid_response': 'PowerShell 응답에 변경된 작업 ID 목록이 없어요.',
  'windows.wsh_blocked': ({ key }) => `${key} 정책이 Windows Script Host를 차단하고 있어요. 새 Cronly 작업을 등록하려면 관리자에게 문의해 주세요.`,
  'windows.launcher': ({ path }) => `Windows 실행 파일 ${path}이 없거나 변경됐어요. 변경된 파일을 확인해 옮긴 뒤 cronly add를 다시 실행해 주세요.`,
  'windows.invalid': ({ id, nativeName }) => `Windows 작업 ${nativeName}을 관리할 수 없어요. 작업 스케줄러에서 소유자, 트리거, 동작, 실행 계정과 실행 설정을 확인해 주세요. Cronly 소유 작업은 cronly remove --id ${id}로 지울 수 있어요.`,
  'windows.duplicates': `같은 파일에 Windows 작업이 여러 개 있어요. ID로 중복 작업을 제거해 주세요.`,
  'windows.empty': `등록된 Windows 작업이 없어요.`,
  'windows.unhealthy': ({ id, result }) => `Windows 작업 ${id}이 비활성 상태이거나 종료 코드 ${result}을 반환했어요.`,

  'systemd.empty': `등록된 systemd 타이머가 없어요.`,
  'systemd.foreign': ({ name }) => `${name}을 관리할 수 없어요. systemctl --user cat ${name}으로 유닛과 추가 설정을 확인해 주세요.`,
  'systemd.unavailable': ({ detail }) => `systemd 사용자 관리자에 연결할 수 없어요. 사용자 세션에서 실행하거나, cron이 설치되어 있으면 CRONLY_BACKEND=cron을 설정해 주세요. ${detail}`,
  'systemd.load_failed': ({ name, state }) => `systemd가 ${name} 유닛을 불러오지 못했어요(LoadState=${state}). 사용자 저널을 확인해 주세요. cron이 설치되어 있으면 CRONLY_BACKEND=cron을 사용할 수 있어요.`,
  'systemd.linger': `Linger=no예요. 로그아웃하면 사용자 타이머가 멈춰요. 부팅할 때부터 실행하려면 이 계정에 loginctl enable-linger를 사용해 주세요.`,
  'systemd.invalid': ({ id, path, timer }) => `유닛 파일이 누락되거나 수정됐어요. Cronly 소유 작업은 add를 다시 실행하거나 remove --id ${id}로 삭제할 수 있어요. 소유자를 확인할 수 없으면 ${path} 및 ${timer}를 살펴보세요.`,
  'systemd.rollback': ({ message, rollback }) => `${message}. 기존 타이머 복원에도 실패했어요: ${rollback}`,
  'systemd.unhealthy': ({ id, timer, enabled, result }) => `  ${id}: 타이머 ${timer} (${enabled}), 서비스 실행 결과 ${result}`,
  'launchd.empty': `관리 중인 launchd 작업이 없어요.`,
  'launchd.schedule_and': `이 날짜·요일 조합은 launchd로 표현할 수 없어요. 일정을 단순화하거나 CRONLY_BACKEND=cron을 사용해 주세요.`,
  'launchd.schedule_limit': ({ max }) => `일정 조합이 너무 많아요 (최대 ${max}개). 범위를 줄이거나 CRONLY_BACKEND=cron을 사용해 주세요.`,
  'launchd.invalid_plist': ({ path }) => `Cronly LaunchAgent 파일이 올바르지 않아요: ${path}`,
  'launchd.invalid_entry': ({ id, path }) => `  ⚠ ${id}: Cronly가 기록한 내용과 달라서 건너뛴 LaunchAgent예요: ${path}. 해당 스크립트를 cronly add로 다시 등록하거나 cronly remove --id ${id}로 삭제해 주세요.`,
  'launchd.newer_entry': ({ id, path }) => `  ⚠ ${id}: 더 새로운 버전의 Cronly가 기록한 LaunchAgent라서 건너뛰었어요: ${path}. Cronly를 업그레이드하면 관리할 수 있어요.`,
  'launchd.unreadable_entry': ({ path }) => `  ⚠ 읽을 수 없어서 건너뛴 LaunchAgent예요: ${path}. 파일 권한을 확인하거나 파일을 삭제해 주세요.`,
  'launchd.stray_entry': ({ path }) => `  ⚠ Cronly LaunchAgent의 이름 형식이 아니라서 건너뛴 파일이에요: ${path}. 남은 복사본이라면 삭제해 주세요.`,
  'launchd.command_failed': ({ command, message }) => `launchctl ${command} 실패: ${message}`,
  'launchd.rollback_failed': ({ message, rollback }) => `${message}; 이전 LaunchAgent 복원에도 실패했어요: ${rollback}`,
  'launchd.legacy_conflict': ({ path }) => `cron에 등록된 작업이에요: ${path}. CRONLY_BACKEND=cron cronly remove로 삭제한 뒤 다시 등록해 주세요.`,
  'launchd.legacy_hint': ({ count }) => `  이전 cron 작업: ${count}개. CRONLY_BACKEND=cron cronly list로 확인해 주세요.`,
  'launchd.orphan_loaded': ({ id }) => `일치하는 Cronly 파일 없이 LaunchAgent ${id}가 실행 중이에요. 해당 작업을 해제한 뒤 다시 등록해 주세요.`,
  'launchd.session_ok': `  launchd 로그인 세션: 사용 가능`,
  'launchd.not_loaded': ({ id }) => `  ⚠ ${id}: LaunchAgent가 등록되지 않았어요. cronly add로 다시 등록해 주세요.`,
  'launchd.last_failed': ({ id, code }) => `  ⚠ ${id}: 마지막 실행이 실패했어요 (종료 코드 ${code}). 작업 로그를 확인해 주세요.`,
  'launchd.check_failed': ({ message }) => `  launchd 점검 실패: ${message}`,

  'errors.extra_args': ({ command, extra }) => `'${command}' 명령에 불필요한 인자가 있어요: ${extra}`,
  'errors.unknown_option': ({ flags }) => `알 수 없는 옵션이에요: ${flags}`,
  'errors.missing_value': ({ flag }) => `${flag}에 값이 필요해요.`,
  'errors.unexpected_value': ({ flag }) => `${flag}에는 값을 붙일 수 없어요.`,
  'errors.unknown_command': ({ command }) => `알 수 없는 명령어예요: ${command}`,
  'errors.runtime': ({ message }) => `오류가 났어요: ${message}`,
  'errors.invalid_lang': ({ lang }) => `지원하지 않는 언어예요: ${lang}. 지원: en, ko, ja, zh`,
}
