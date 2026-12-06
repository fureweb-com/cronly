# Cronly 2.1.1

[![npm version](https://img.shields.io/npm/v/%40fureweb%2Fcronly?logo=npm)](https://www.npmjs.com/package/@fureweb/cronly)
[![license](https://img.shields.io/github/license/fureweb-com/cronly)](https://github.com/fureweb-com/cronly/blob/main/LICENSE)
[![tests](https://github.com/fureweb-com/cronly/actions/workflows/ci.yml/badge.svg)](https://github.com/fureweb-com/cronly/actions/workflows/ci.yml)
[![coverage](https://codecov.io/github/fureweb-com/cronly/graph/badge.svg?branch=main)](https://app.codecov.io/github/fureweb-com/cronly)

[English](./README.md) | **한국어** | [日本語](./README.ja.md) | [中文](./README.zh.md)

Cronly는 **Linux의 systemd 사용자 타이머**, **macOS의 launchd LaunchAgent**, **Windows의 내장 작업 스케줄러**로 스크립트를 예약해요. `run --wait`로 등록한 스크립트를 바로 실행하면 실행 상태와 종료 코드를 JSON으로 확인할 수 있어요. 실행에 필요한 외부 npm 패키지도 없어요.

Linux에서 이미 작업을 예약해 두었다면 [1.x cron 작업을 systemd로 옮기는 방법](#migration)을 먼저 확인해 주세요.

## 설치하고 첫 작업 등록하기

Node.js 14.8.0 이상이 필요해요. Windows에서는 아래 명령을 명령 프롬프트에서 실행하세요. `--wait`를 쓰려면 작업 스케줄러에서 **모든 작업 기록 사용**을 켜세요.

```bash
npm install --global @fureweb/cronly@2.1.1
cronly --version
```

`cronly --version`의 출력은 `2.1.1`이에요. 스크립트를 보관할 빈 디렉터리에 다음 한 줄을 `report.mjs`로 저장하세요.

```js
console.log(new Date().toISOString())
```

같은 디렉터리에서 스크립트를 평일 오전 9시(현지 시각)로 예약한 뒤, 지금 한 번 실행해서 결과를 확인하세요.

```bash
cronly add ./report.mjs --name weekday-report --weekdays --at 09:00
cronly run --name weekday-report --wait
```

아래는 Linux에서 실행했을 때의 JSON 예시예요. `state`가 `succeeded`이고 `exitCode`가 `0`이면 스크립트가 성공적으로 끝난 거예요. `runId`는 실행할 때마다 달라져요.

```json
{
  "schemaVersion": 1,
  "backend": "systemd",
  "target": "68b547a7",
  "state": "succeeded",
  "runId": "9fc8af9343534c41a7e529ee10ab6cd8",
  "exitCode": 0,
  "signal": null
}
```

스크립트가 출력한 UTC 시각은 `cronly logs --name weekday-report`로 확인하세요. 아래 예제를 모두 마치면 `cronly remove --name weekday-report`로 일정을 삭제하세요.

## Cronly 업데이트

다음 릴리스부터 `cronly update`를 쓸 수 있어요. 2.1.1 이하를 사용 중이라면 새 릴리스가 나온 뒤 `npm install --global @fureweb/cronly@latest`로 처음 한 번 업데이트하세요.

`cronly update`를 실행하면 지금 npm의 최신 버전을 확인해요. 일반 터미널에서 `cronly`만 실행하거나 스크립트 관리 명령이 성공하면 현지 날짜 기준 하루 한 번 자동으로 확인해요. 새 버전이 있으면 현재 버전과 새 버전을 보여줘요. `y`를 입력하면 사용 중인 npm 전역 설치본을 표시된 버전으로 업데이트하고, Enter를 누르면 건너뛰어요.

자동화에서는 `cronly update --json`으로 설치 없이 `currentVersion`, `latestVersion`, `updateAvailable`을 확인할 수 있어요. 파이프·CI 환경, 서비스 명령, 도움말, 버전 조회, 기계 판독용 출력에서는 자동 확인을 건너뛰어요. 터미널에서도 자동 확인을 끄려면 `CRONLY_NO_UPDATE_CHECK=1`을 설정하세요. 프로젝트 의존성, 소스 체크아웃, `npx`로 실행한 사본은 원래 설치한 도구로 업데이트하세요.

## 실행에 필요한 구성 요소

| 플랫폼 | 시스템 요구사항 |
| --- | --- |
| Linux | systemd 237 이상 사용자 관리자, `systemctl --user`, `/bin/sh`, `--wait`에 필요한 `busctl` |
| macOS | GUI 로그인 세션, `launchctl`, 기존 작업 조회용 기본 `crontab` 명령 |
| Windows | 로그인한 사용자 세션, 작업 스케줄러 서비스, Windows PowerShell 5.1, Windows Script Host(JScript) |
| cron 선택 시(Unix) | `crontab`, 실행 중인 cron 스케줄러, `/bin/sh` |

Linux에서는 systemd 사용자 관리자가 실행 중이면 Cronie나 `crontab`을 설치할 필요가 없어요. PowerShell 실행 정책이 npm의 실행 스크립트를 차단하면 `npm.cmd`, `npx.cmd`, `cronly.cmd`를 사용하세요.

## 이름으로 일정 관리하기

같은 스크립트에 여러 일정을 등록할 수 있어요. 이름은 대소문자를 구분하며 현재 사용자가 선택한 스케줄러 안에서 고유해요. 1~64자로, 첫 글자는 한글을 포함한 유니코드 문자나 숫자를 쓰세요. 이후에는 문자와 숫자 외에 `.`, `_`, `-`도 쓸 수 있어요.

같은 파일과 이름으로 `add`를 다시 실행하면 해당 일정을 갱신해요. 같은 파일을 가리키는 심볼릭 링크도 인식해요. 이름 없이 등록한 작업은 별도 일정이에요. `run`, `status`, `logs`, `remove`에는 경로, `--name`, `--id` 중 하나를 지정하세요. 한 경로에 일정이 여러 개라면 이름이나 ID로 선택하세요.

```sh
cronly add ./report.mjs --name weekday-report --weekdays --at 10:00
cronly add ./report.mjs --name weekend-report --weekends --at 11:00
cronly list
cronly remove --name weekend-report
```

## 스크립트와 에이전트에서 사용하기

위에서 등록한 `weekday-report`를 등록할 때와 같은 OS 계정과 백엔드로 조회하세요. `backup.service`처럼 이미 설치된 Linux 서비스는 [시스템 서비스 명령](#system-services)을 사용하세요.

```sh
cronly list --json
cronly run --name weekday-report --wait --timeout 30
cronly status --name weekday-report
cronly logs --name weekday-report --tail 20
```

`list --json`은 현재 백엔드에 등록된 스크립트 목록을 배열로 반환해요. `valid`가 `true`인 항목의 `id`를 `--id`에, 또는 이름을 `--name`에 전달하세요. 등록 항목이 없으면 `[]`예요.

`run --wait`와 `status`는 각각 stdout에 JSON 객체 하나를 출력해요. `target`은 스크립트의 등록 ID 또는 `.service`를 포함한 유닛 이름이고, `runId`는 개별 실행의 ID예요. `status`는 예약 실행까지 포함해 스케줄러가 기억하는 가장 최근 실행을 보여줘요. 같은 대상에서 두 `runId`가 모두 `null`이 아니고 일치해야 같은 실행으로 볼 수 있어요. 확인할 수 없는 종료 코드와 신호는 `null`이에요.

예를 들어 Linux 스크립트가 종료 코드 7을 반환하면 다음과 같은 결과를 받아요.

```json
{"schemaVersion":1,"backend":"systemd","target":"68b547a7","state":"failed","runId":"407e4a52bb2f4ddb813fcdb2b8944a91","exitCode":7,"signal":null}
```

| `state` | 의미와 다음 행동 |
| --- | --- |
| `requested` | 네이티브 스케줄러가 `run --json` 요청을 접수했고 `runId`는 `null`이에요. 개별 실행의 결과가 필요하면 처음부터 `--wait`를 쓰세요. |
| `running` | 작업이 실행 중이에요. 잠시 후 `status`로 다시 조회하세요. |
| `succeeded` | 스케줄러가 성공을 확인했어요. `run --wait`의 종료 코드는 0이에요. |
| `failed` | 프로세스나 작업의 종료 코드 `exitCode` 또는 종료 신호 번호 `signal`을 확인하세요. 대기 명령은 종료 코드가 1–255이면 그 값, 그 밖에는 1을 반환해요. |
| `timeout` | 대기 시간이 지나 CLI가 124로 종료했어요. 작업은 계속될 수 있으니 재실행 전에 `status`를 확인하세요. |
| `unknown` | 스케줄러에 결과가 남아 있지 않거나 이번 실행을 특정할 수 없어요. 대기 명령은 1로 종료해요. 재시도 전에 작업 로그를 확인하세요. |

`--timeout`은 `--wait`와 함께 1–86400초 사이의 정수로 지정하고, 기본값은 60초예요. `status`는 조회에 성공하면 상태에 관계없이 0으로 종료해요. `run --wait`가 0이 아닌 값으로 끝나도 stdout에서 실행 결과를 읽으세요. JSON 모드의 명령 오류는 stderr에 `{"error":{"code":"…","message":"…"}}`로 출력해요. `ALREADY_RUNNING`이면 `status`를, `NOT_FOUND`이면 `list --json` 또는 `service list`를 확인하세요.

Linux는 `busctl`로 실행을 추적하고 서비스에 설정된 성공 종료 코드를 반영해요.

Windows에서 `--wait`를 쓰려면 작업 스케줄러의 **모든 작업 기록 사용**을 켜세요. 꺼져 있으면 시작 전에 `HISTORY_DISABLED`를 반환해요. 새 실행이 마지막 작업 결과를 덮어쓰면 이전에 실패한 실행의 `exitCode`가 `null`일 수 있어요.

선택형 Unix cron 백엔드는 수동 실행에 등록된 작업 디렉터리·런타임·PATH를 쓰고 나머지 환경 변수는 호출한 셸에서 상속해요. cron의 `run --json`은 스크립트가 끝날 때까지 기다리고, `status`는 `unknown`을 반환해요.

스크립트 출력은 등록한 로그에 쌓여요. 로그 경로가 없는 이전 cron 작업은 JSON 모드에서 스크립트 출력을 생략해요. 스크립트 백엔드는 `CRONLY_BACKEND`에 `systemd`, `launchd`, `windows`, `cron` 중 하나를 지정해 선택할 수 있어요.

<a id="migration"></a>

## Linux에서 1.x cron 작업을 systemd로 옮기기

CLI를 업그레이드해도 기존 작업은 사용자 crontab에 남아요. 옮기는 동안에는 cron을 설치하고 실행한 상태로 두세요. systemd 사용자 관리자가 없는 환경에서는 Cronly 명령에 `CRONLY_BACKEND=cron`을 지정해 계속 cron을 사용할 수 있어요.

1. 작업을 등록했던 계정에서 systemd 사용자 관리자에 연결되는지 확인하세요. 기존 Cronly 작업을 조회해 스크립트 경로, 일정, 런타임을 기록해 두세요.

   ```bash
   systemctl --user list-timers --all
   CRONLY_BACKEND=cron cronly list
   CRONLY_BACKEND=cron cronly print
   ```

2. 작업을 하나씩 옮기세요. 아래는 평일 오전 9시에 Node.js로 실행하던 `report.mjs`의 예시예요. 실제 작업에 맞게 경로, 일정, 런타임을 바꿔 주세요. 같은 파일이 cron에 등록돼 있으면 Cronly가 systemd에 중복 등록하는 것을 막아요.

   ```bash
   CRONLY_BACKEND=cron cronly remove ./report.mjs &&
     CRONLY_BACKEND=systemd cronly add ./report.mjs --schedule '0 9 * * 1-5' --runtime node
   ```

   새 작업 등록에 실패하면 기록해 둔 설정으로 `CRONLY_BACKEND=cron cronly add`를 실행해 cron 작업을 복구할 수 있어요.

3. 새로 등록된 작업과 다음 실행 시각을 확인하세요. systemd의 `doctor`는 cron에 남아 있는 작업을 참고 정보로 표시해요. cron 패키지까지 제거하려면 `crontab -l`의 수동 항목과 이 시스템에서 cron을 쓰는 다른 작업도 확인해 주세요.

   ```bash
   CRONLY_BACKEND=systemd cronly list
   systemctl --user list-timers --all 'cronly-*.timer'
   CRONLY_BACKEND=systemd cronly doctor
   ```

## 일정 지정하기

`add` 한 번에 일정 하나를 지정해요. 시각은 스케줄러의 현지 시간대로 시와 분을 두 자리씩 `HH:MM` 형식으로 입력하세요. 요일은 `sun`, `mon`, `tue`, `wed`, `thu`, `fri`, `sat`를 써요.

| 일정 | 옵션 |
| --- | --- |
| 매일 08:00 | `--daily 08:00` |
| 4시간마다 | `--every-hours 4` |
| 10분마다 | `--every-minutes 10` |
| 매주 토요일 10:00 | `--weekly sat --at 10:00` |
| 월·수·금 09:00 | `--days mon,wed,fri --at 09:00` |
| 평일 09:00 | `--weekdays --at 09:00` |
| 주말 10:00 | `--weekends --at 10:00` |
| 매월 15일 09:00 | `--schedule "0 9 15 * *"` |
| 시작 시 실행 (플랫폼별 시점은 아래 참고) | `--reboot` |

`--every-hours`에는 **1, 2, 3, 4, 6, 8, 12**를, `--every-minutes`에는 **1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30**을 쓸 수 있어요. 하루나 한 시간을 같은 간격으로 나눌 수 있는 값이에요. 다른 일정은 분·시·일·월·요일 순서의 표현식을 따옴표로 감싸 `--schedule`에 전달하세요. 숫자 필드에는 와일드카드, 목록, 범위, 간격을 쓸 수 있어요. 별칭은 `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`, `@annually`, `@reboot`를 지원해요.

## 스케줄러별 실행 방식

### Linux · systemd

작업을 소유한 계정으로 `systemctl --user list-timers --all`을 실행하면 현재 세션에서 사용자 관리자에 연결되는지 확인할 수 있어요. SSH나 CI에서 실행할 때도 같은 방법으로 확인하세요.

작업마다 `cronly-<id>.service`와 `cronly-<id>.timer`를 만들어요. 기본 위치는 `~/.config/systemd/user/`이고, `XDG_CONFIG_HOME`을 절대 경로로 설정하면 `$XDG_CONFIG_HOME/systemd/user/`에 저장해요. 달력 일정은 등록하는 순간부터 다음 실행 시각을 기다려요. 그 시각에 같은 서비스가 아직 실행 중이면 해당 회차를 건너뛰어요.

유닛 파일 하나가 없거나 수정됐다면 처음 사용한 `add` 명령으로 복구하거나 `cronly remove --id <id>`로 지울 수 있어요. 소유자를 확인할 수 없는 파일은 보존해요. 유닛 원본 하나만 남아도 이름이나 스크립트 경로로 작업 로그를 조회하거나 작업을 삭제할 수 있어요.

`--reboot` 작업은 **사용자 관리자가 다음에 시작될 때** 처음 실행돼요. 서버에서 로그인 전부터 작업을 실행하고 로그아웃 뒤에도 예약 작업이 계속 돌아가야 한다면 해당 계정에서 `loginctl enable-linger "$USER"`로 linger를 켜 주세요.

<a id="system-services"></a>

### Linux · 기존 시스템 서비스

`cronly service`는 Linux에 설치된 시스템 서비스에 타이머를 추가해요. 예제의 `backup.service`는 `systemctl --system cat backup.service`로 확인할 수 있어요. 다른 서비스를 예약할 때는 `backup`을 해당 서비스 이름으로 바꾸세요. 실행 계정, 권한, 환경 파일과 저널은 기존 서비스 설정을 따라요. 이미 다른 타이머가 이 서비스를 실행한다면 아래의 타이머 이전 절차를 사용하세요.

```sh
sudo cronly service add backup --daily 03:00
cronly service list
sudo cronly service run backup --wait
cronly service status backup
sudo cronly service logs backup --tail 20
```

`service add`, `service list`, `service migrate`는 성공하면 JSON을 반환해요. `service list`에서 타이머별 다음 실행 시각을, `service status`에서 최근 실행 결과를 확인할 수 있어요. `--wait`는 `Type=oneshot` 서비스에서 쓸 수 있어요. 다른 서비스 유형은 `sudo cronly service run backup`으로 시작을 요청하세요. 타이머 등록·삭제와 이전 적용에는 root 권한이 필요해요. 서비스 시작과 저널 열람에는 시스템의 권한 설정이 적용돼요.

`--daily`는 서버의 현지 시각을 사용해요. 초나 시간대를 지정하려면 systemd 달력 표현식을 쓰세요. 같은 서비스에 `add`를 다시 실행하면 일정 전체가 바뀌어요.

```sh
sudo cronly service add backup --on-calendar '*-*-* 03:00:05 Asia/Seoul'
```

새 타이머의 기본값은 `--accuracy 1s`와 `--persistent true`예요. 타이머를 다시 활성화하면 systemd가 놓친 예약을 한 번 실행할 수 있어요. 값을 바꾸려면 `service add`에 `--accuracy 10s --persistent false`처럼 옵션을 붙이세요. 일정을 갱신할 때 생략한 옵션은 기존 값을 유지하고, 중지된 타이머는 중지 상태로 남아요. 서비스는 유지하고 일정만 삭제하려면 `sudo cronly service remove backup`을 실행하세요.

기존 타이머를 옮길 때는 교체 대상을 미리 확인한 후 적용하세요.

```sh
cronly service migrate report.timer archive.timer --dry-run
sudo cronly service migrate report.timer archive.timer
```

`/etc/systemd/system`의 달력 타이머 중 `enabled`이고 `active` 상태이며, 별도 덮어쓰기 설정이 없고, 같은 서비스를 실행하는 다른 타이머가 없는 경우에 이전할 수 있어요. 일정, 시간대, 실행 허용 오차와 놓친 예약 처리 설정을 유지해요. 적용 결과의 `backup` 필드에 원본 정의를 보관한 `/var/lib/cronly` 아래의 디렉터리가 표시돼요. 기존 타이머를 끈 뒤 새 타이머를 켜고, 적용에 실패하면 원본 복구를 시도해요. 실행 중인 서비스는 계속 동작해요.

### macOS · launchd

작업마다 `~/Library/LaunchAgents/com.fureweb.cronly.<id>.plist`를 만들고 사용자의 GUI 로그인 세션에서 실행해요. `--reboot` 작업은 등록, 재등록, 로그인 시 실행돼요. 잠든 동안 놓친 달력 일정은 깨어날 때 한 번으로 합쳐 실행될 수 있어요. 달력 조합이 4,096개를 넘거나 `0 0 */2 * 1`처럼 날짜와 요일 조건을 launchd에서 정확히 표현할 수 없으면 등록 단계에서 알려 줘요.

### Windows · 작업 스케줄러

작업은 등록한 사용자가 로그인한 동안 실행돼요. `--reboot` 작업은 다음 로그인 때 실행돼요. JavaScript는 Node.js로, `.exe`는 직접 실행해요. 다른 인터프리터는 설치한 뒤 `--runtime`으로 지정할 수 있어요.

작업은 콘솔 창 없이 실행되고 스크립트의 종료 코드를 반환해요. 공용 실행기는 `%LOCALAPPDATA%\Cronly\windows-launcher-v1.js`에 저장돼요. 정책이 Windows Script Host를 차단하면 `add`는 작업 등록 전에 중단되고 `doctor`는 해당 레지스트리 설정을 표시해요.

PowerShell은 예약된 `.ps1`을 실행할 때 실행 정책을 적용해요. `Restricted`에서는 등록에 성공해도 실제 실행이 차단되어 로그에 `UnauthorizedAccess`가 기록될 수 있어요. 위 JavaScript 예제는 이 정책에서도 실행돼요. [Windows PowerShell 실행 정책](https://learn.microsoft.com/ko-kr/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)

```powershell
Get-ExecutionPolicy
cronly.cmd add .\report.mjs --name weekday-report --weekdays --at 09:00
```

날짜와 요일을 동시에 제한하는 cron 표현식이나 트리거가 48개를 넘는 일정은 Windows에서 등록할 수 없어요. 기본 로그 경로는 `%USERPROFILE%\.cronly\logs\<id>.log`예요.

작업 스케줄러에서 트리거, 동작, 실행 계정, 배터리 설정, 시간 제한, 중복 실행 정책을 수정하면 `doctor`가 해당 작업 이름을 표시해요. 정의를 확인하고 Cronly 소유 작업이라면 `cronly remove --id <id>`로 지운 뒤 다시 등록하세요.

### cron을 선택한 경우

사용자 crontab과 이를 실행할 cron 스케줄러가 있는 환경에서 `CRONLY_BACKEND=cron`을 지정하세요. Cronly는 사용자 crontab에서 자신이 표시한 블록을 관리해요. Linux에서는 `doctor`가 프로세스 목록을 읽을 수 있을 때 cron 데몬도 확인해요.

Cronly는 자신의 crontab 변경을 한 번에 하나씩 처리해요. `crontab -e`로 직접 편집할 때는 편집을 마친 뒤 Cronly에서 작업을 추가하거나 삭제하세요. cron 백엔드가 생성하는 명령은 한 줄에 최대 999바이트예요.

## 스크립트 실행 환경과 로그

- 각 작업은 **스크립트가 있는 디렉터리**에서 실행하므로 `./config.json` 같은 상대 경로는 그 위치를 기준으로 해석돼요.
- **JavaScript 파일**(`.js`, `.mjs`, `.cjs`)은 `add`를 실행한 Node.js로 구동해요. Unix에서 `.sh` 파일은 첫 줄의 `#!` 선언에 지정된 인터프리터를 사용하고, 선언이 없으면 `/bin/sh`로 실행해요. 다른 인터프리터는 `--runtime python3`처럼 지정하고, 실행 권한이 있는 파일을 직접 실행할 때는 `--runtime exec`를 쓰세요. `#!/bin/bash -e`처럼 첫 줄에 인터프리터 옵션이 있으면 실행 권한을 부여해야 옵션까지 적용돼요.
- Unix 작업의 **PATH**에는 등록에 사용한 Node.js의 디렉터리, `/usr/bin`, `/bin`이 차례로 들어가요. 해당 Node.js를 제거했다면 새 버전으로 작업을 다시 등록하세요. Windows에서는 상속받은 PATH 맨 앞에 Node.js 디렉터리를 추가해요.
- 등록할 때 **로그 경로**를 출력해요. 표준 출력과 오류는 모두 `~/.cronly/logs/<id>.log`에 이어 써요. 등록 시 `CRONLY_HOME`을 지정하면 로그는 `$CRONLY_HOME/logs/`에 저장하고, 작업은 같은 사용자의 스케줄러에서 관리해요. 로그 로테이션은 직접 설정해야 해요.

## 작업 조회와 삭제

| 명령 | 동작 |
| --- | --- |
| `cronly list` | 작업 ID, 이름, 일정, 경로, 런타임을 확인해요. |
| `cronly list --json` | 스크립트 등록 목록을 JSON으로 조회해요. |
| `cronly run --name weekday-report` | 등록된 작업을 한 번 실행해요. |
| `cronly run --name weekday-report --wait` | 이번 실행이 끝날 때까지 기다리고 결과를 JSON으로 받아요. |
| `cronly status --name weekday-report` | 작업을 시작하지 않고 최근 실행 결과를 조회해요. |
| `cronly logs --name weekday-report --tail 20` | 작업 로그의 마지막 20줄을 출력해요. |
| `cronly print` | 관리 중인 systemd 유닛, LaunchAgent plist, Windows 작업 XML 또는 crontab 블록 원문을 출력해요. |
| `cronly doctor` | 스케줄러 상태, 스크립트와 런타임 권한, 로그 경로를 점검해요. 문제가 있으면 종료 코드 1을 반환해요. |
| `cronly remove ./report.mjs` | 이 파일의 예약을 삭제해요. |
| `cronly remove --id 68b547a7` | `list`에서 확인한 ID로 예약을 삭제해요. |

위 Linux 예제의 타이머 상태와 최근 실행 로그는 다음 명령으로 확인할 수 있어요.

```bash
systemctl --user status cronly-68b547a7.timer
cronly logs --id 68b547a7 --tail 20
```

스크립트 명령의 한국어 도움말은 `cronly --lang ko --help`, Linux 시스템 서비스 명령의 도움말은 `cronly service --help`로 확인하세요. 지원하는 언어 코드는 `en`, `ko`, `ja`, `zh`이고, 기본 언어는 `CRONLY_LANG`으로 지정해요.

## 개발 및 테스트

전역 설치 없이 도움말을 보려면 `npx @fureweb/cronly@2.1.1 --help`를 실행하세요. 저장소에서 직접 설치하려면 `npm pack` 후 `npm install --global ./fureweb-cronly-2.1.1.tgz`를 실행하세요.

Linux, macOS, Windows CI는 `.nvmrc`에 고정한 Node.js LTS 버전을 사용해요. Linux에서는 최소 지원 버전인 14.8.0으로도 실제 systemd 통합 테스트를 실행해요. 로컬 커버리지 검사에는 고정된 LTS 버전을 사용하세요.

```bash
npm ci
npm test
npm run test:coverage
```

실제 스케줄러를 사용하는 통합 테스트도 있어요. Linux 사용자 세션에서는 `npm run test:systemd`, macOS GUI 세션에서는 `npm run test:launchd`를 실행하세요. cron 통합 테스트는 테스트용 계정의 crontab에서 `npm run test:integration`으로 실행해요.

Windows 로그인 세션에서는 `npm.cmd test`와 `npm.cmd run test:windows`가 같은 작업 스케줄러 테스트를 실행해요. 1분 예약으로 JavaScript가 실제 실행되는지 확인한 뒤, 서명되지 않은 로컬 `.ps1` 작업을 이름으로 실행해요. `Restricted`에서는 JavaScript 검사를 통과해도 마지막 PowerShell 검사가 실패해요.

## 라이선스

[MIT](./LICENSE)
