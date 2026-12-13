# Cronly 2.2.0

[![npm version](https://img.shields.io/npm/v/%40fureweb%2Fcronly?logo=npm)](https://www.npmjs.com/package/@fureweb/cronly)
[![license](https://img.shields.io/github/license/fureweb-com/cronly)](https://github.com/fureweb-com/cronly/blob/main/LICENSE)
[![tests](https://github.com/fureweb-com/cronly/actions/workflows/ci.yml/badge.svg)](https://github.com/fureweb-com/cronly/actions/workflows/ci.yml)
[![coverage](https://codecov.io/github/fureweb-com/cronly/graph/badge.svg?branch=main)](https://app.codecov.io/github/fureweb-com/cronly)

[English](../README.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | **中文**

Cronly 使用 **Linux 的 systemd 用户定时器**、**macOS 的 launchd LaunchAgent** 和 **Windows 内置的任务计划程序**定时执行脚本。使用 `run --wait` 可以立即运行一次已注册的脚本，并以 JSON 格式获取执行状态和退出码。Cronly 没有 npm 运行时依赖。

如果 Linux 上已经有定时任务，请先查看[如何将 1.x 的 cron 任务迁移到 systemd](#migration)。

## 安装并注册第一个任务

需要 Node.js 14.8.0 或更高版本。在 Windows 上，请在命令提示符中运行以下示例。使用 `--wait` 前，请在任务计划程序中**启用所有任务历史记录**。

```bash
npm install --global @fureweb/cronly@2.2.0
cronly --version
```

`cronly --version` 应显示 `2.2.0`。在准备用来存放脚本的空目录中，将下面一行保存为 `report.mjs`。

```js
console.log(new Date().toISOString())
```

在同一目录中，将脚本设为每个工作日当地时间上午 9 点运行，再立即运行一次并等待结果。

```bash
cronly add ./report.mjs --name weekday-report --weekdays --at 09:00
cronly run --name weekday-report --wait
```

以下是 Linux 上的 JSON 输出示例。`state` 为 `succeeded` 且 `exitCode` 为 `0` 表示脚本已成功执行。每次运行的 `runId` 都不同。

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

运行 `cronly logs --name weekday-report` 可查看脚本输出的 UTC 时间。试完后面的示例后，可用 `cronly remove --name weekday-report` 删除该计划。

## 更新 Cronly

Cronly 2.2.0 新增了 `cronly update`。如果当前版本为 2.1.1 或更早，请先运行一次 `npm install --global @fureweb/cronly@latest` 完成升级。

运行 `cronly update` 可立即检查 npm 上的最新版本。在交互式终端中，单独运行 `cronly` 或成功执行脚本管理命令后，也会按本地日期每天自动检查一次。如果有新版本，Cronly 会显示当前版本和新版本。输入 `y` 会将当前使用的 npm 全局安装更新到显示的版本，按 Enter 即可跳过。

自动化脚本可以用 `cronly update --json` 查询 `currentVersion`、`latestVersion` 和 `updateAvailable`，无需安装更新。管道、CI、服务命令、帮助、版本查询和机器可读输出均跳过每日检查。在终端设置 `CRONLY_NO_UPDATE_CHECK=1` 也可关闭每日检查。通过项目依赖、源码检出或 `npx` 使用 Cronly 时，请使用原来的安装方式更新。

## 运行条件

| 平台 | 所需系统组件 |
| --- | --- |
| Linux | systemd 237 或更高版本的用户管理器、`systemctl --user`、`/bin/sh`，使用 `--wait` 还需要 `busctl` |
| macOS | 图形登录会话、`launchctl`，以及检查旧任务所用的系统 `crontab` 命令 |
| Windows | 已登录的用户会话、任务计划程序服务、Windows PowerShell 5.1、Windows Script Host（JScript） |
| 可选 cron（Unix） | `crontab`、运行中的 cron 调度器、`/bin/sh` |

Linux 的 systemd 用户管理器运行时，无需安装 Cronie 或 `crontab`。如果 PowerShell 的执行策略阻止 npm 的启动脚本，请使用 `npm.cmd`、`npx.cmd` 和 `cronly.cmd`。

## 命名计划

同一脚本可以注册多个计划。名称区分大小写，在当前用户选定的调度器内唯一。名称长度为 1～64 个字符，以 Unicode 字母（含汉字）或数字开头，后续还可使用 `.`、`_` 和 `-`。

用同一文件和名称再次运行 `add` 即可更新该计划。Cronly 也能识别指向同一文件的符号链接。省略名称时会单独注册一个按路径管理的计划。调用 `run`、`status`、`logs` 或 `remove` 时，从文件路径、`--name`、`--id` 中选择一项。如果一个路径匹配多个计划，请用名称或 ID 选择其中一个。

```sh
cronly add ./report.mjs --name weekday-report --weekdays --at 10:00
cronly add ./report.mjs --name weekend-report --weekends --at 11:00
cronly list
cronly remove --name weekend-report
```

## 在脚本和智能体中使用

在注册时的操作系统账户和后端下操作上方的 `weekday-report`。对于 `backup.service` 等已安装的 Linux 服务，请使用[系统服务命令](#system-services)。

```sh
cronly list --json
cronly run --name weekday-report --wait --timeout 30
cronly status --name weekday-report
cronly logs --name weekday-report --tail 20
```

`list --json` 以数组形式返回当前后端注册的脚本。选择 `valid` 为 `true` 的条目，将其 `id` 传给 `--id`，或将名称传给 `--name`。无注册项时返回 `[]`。

`run --wait` 和 `status` 各向标准输出写入一个 JSON 对象。`target` 是脚本的注册 ID 或含 `.service` 后缀的完整单元名，`runId` 标识一次执行。`status` 返回调度器记录的最近一次执行，包括定时触发的执行。对于同一目标，只有两个非 `null` 的 `runId` 相同，才能确认是同一次执行。 无法取得的退出码和信号为 `null`。

例如，Linux 脚本以退出码 7 结束时，会得到如下结果。

```json
{"schemaVersion":1,"backend":"systemd","target":"68b547a7","state":"failed","runId":"407e4a52bb2f4ddb813fcdb2b8944a91","exitCode":7,"signal":null}
```

| `state` | 含义与下一步 |
| --- | --- |
| `requested` | 原生调度器已接受 `run --json`，`runId` 为 `null`。如需确认某一次执行的结果，请在启动时使用 `--wait`。 |
| `running` | 任务正在运行，稍后可再次查询 `status`。 |
| `succeeded` | 调度器已确认成功。`run --wait` 的退出码为 0。 |
| `failed` | 查看进程或任务操作的退出码 `exitCode` 或终止信号编号 `signal`。若退出码在 1 到 255 之间，等待命令返回该值，否则返回 1。 |
| `timeout` | 等待超时，CLI 返回 124。任务仍可能完成，再次启动前先查询 `status`。 |
| `unknown` | 调度器未保留结果，或无法确定本次执行。等待命令返回 1。重试前先查看任务日志。 |

`--timeout` 与 `--wait` 一起使用，取 1 到 86400 之间的整数秒，默认为 60 秒。`status` 查询成功时，无论任务状态如何都返回 0。即使 `run --wait` 返回非零值，也应读取标准输出中的执行结果。JSON 模式的命令错误会以 `{"error":{"code":"…","message":"…"}}` 写入标准错误。遇到 `ALREADY_RUNNING` 请查询 `status`，遇到 `NOT_FOUND` 请检查 `list --json` 或 `service list`。

Linux 通过 `busctl` 跟踪启动，并遵循服务配置的成功退出码。

Windows 的 `--wait` 需要在任务计划程序中**启用所有任务历史记录**，未启用时会在启动前返回 `HISTORY_DISABLED`。如果新的运行覆盖了任务的上次结果，先前失败的运行可能会返回 `"exitCode": null`。

可选的 Unix cron 后端手动运行脚本时使用注册时的工作目录、运行时和 PATH，其他环境变量继承自调用方。cron 的 `run --json` 等待脚本结束，`status` 返回 `unknown`。

脚本输出会追加到注册的日志。对于未配置日志的旧版 cron 任务，JSON 模式会丢弃脚本输出。要选择脚本后端，可将 `CRONLY_BACKEND` 设为 `systemd`、`launchd`、`windows` 或 `cron`。

<a id="migration"></a>

## 将 Linux 上的 1.x cron 任务迁移到 systemd

升级 CLI 后，已有任务仍保存在用户的 crontab 中。迁移期间请保留 cron 并让它继续运行。在没有 systemd 用户管理器的机器上，可以为 Cronly 命令设置 `CRONLY_BACKEND=cron`，继续使用 cron。

1. 用原来注册任务的账户确认可以连接 systemd 用户管理器。查看已有的 Cronly 任务，记下每个脚本的路径、计划和运行时。

   ```bash
   systemctl --user list-timers --all
   CRONLY_BACKEND=cron cronly list
   CRONLY_BACKEND=cron cronly print
   ```

2. 逐个迁移任务。以下示例假设 `report.mjs` 原本由 Node.js 在工作日早上 9 点运行。请替换为刚记下的路径、计划和运行时。同一文件仍在 cron 中注册时，Cronly 会阻止它在 systemd 中重复注册。

   ```bash
   CRONLY_BACKEND=cron cronly remove ./report.mjs &&
     CRONLY_BACKEND=systemd cronly add ./report.mjs --schedule '0 9 * * 1-5' --runtime node
   ```

   如果新任务注册失败，可用之前记录的设置，通过 `CRONLY_BACKEND=cron cronly add` 恢复 cron 任务。

3. 检查已注册的任务和下次执行时间。systemd 的 `doctor` 会列出 cron 中剩余的任务，供参考。要卸载 cron 软件包，请先用 `crontab -l` 检查手动添加的任务，并确认机器上是否还有其他任务依赖 cron。

   ```bash
   CRONLY_BACKEND=systemd cronly list
   systemctl --user list-timers --all 'cronly-*.timer'
   CRONLY_BACKEND=systemd cronly doctor
   ```

## 设置执行时间

每次运行 `add` 选择一种计划。时刻按调度器的本地时间填写，小时和分钟均为两位数字，格式为 `HH:MM`。星期用 `sun`、`mon`、`tue`、`wed`、`thu`、`fri`、`sat` 表示。

| 执行时间 | 选项 |
| --- | --- |
| 每天 08:00 | `--daily 08:00` |
| 每 4 小时 | `--every-hours 4` |
| 每 10 分钟 | `--every-minutes 10` |
| 每周六 10:00 | `--weekly sat --at 10:00` |
| 周一、三、五 09:00 | `--days mon,wed,fri --at 09:00` |
| 工作日 09:00 | `--weekdays --at 09:00` |
| 周末 10:00 | `--weekends --at 10:00` |
| 每月 15 日 09:00 | `--schedule "0 9 15 * *"` |
| 启动时（具体时机见下文） | `--reboot` |

`--every-hours` 可选 **1、2、3、4、6、8、12**，`--every-minutes` 可选 **1、2、3、4、5、6、10、12、15、20、30**。这些数值能将一天或一小时等分。其他计划可按分、时、日、月、星期的顺序编写表达式，加上引号后传给 `--schedule`。各数字字段支持通配符、列表、范围和步长。支持的别名为 `@hourly`、`@daily`、`@weekly`、`@monthly`、`@yearly`、`@annually` 和 `@reboot`。

## 各调度器的运行方式

### Linux · systemd

以任务所属的账户运行 `systemctl --user list-timers --all`，可以检查当前会话是否能连接用户管理器。在 SSH 或 CI 会话中也可这样检查。

Cronly 为每个任务创建 `cronly-<id>.service` 和 `cronly-<id>.timer`。默认位置是 `~/.config/systemd/user/`，如果 `XDG_CONFIG_HOME` 设为绝对路径，则存放在 `$XDG_CONFIG_HOME/systemd/user/`。日历定时器注册后就开始等待下次执行。触发时，如果上一次启动的服务仍在运行，本次会跳过。

如果其中一个单元文件缺失或已被修改，可重新执行原来的 `add` 命令修复，或用 `cronly remove --id <id>` 删除。Cronly 会保留无法确认归属的文件。只要仍有一个原始单元，就可以按名称或脚本路径查看日志或删除任务。

`--reboot` 任务在**用户管理器下次启动时**首次运行。如果服务器需要在开机时就执行任务，并在用户退出后继续调度，可为该账户运行 `loginctl enable-linger "$USER"` 以启用 linger。

<a id="system-services"></a>

### Linux · 现有系统服务

`cronly service` 为已安装在 Linux 系统管理器中的服务设置计划。可用 `systemctl --system cat backup.service` 检查示例中的单元。如需调度其他服务，请将 `backup` 替换为本机服务名。运行账户、权限、环境文件和日志沿用该服务的配置。如果已有其他定时器触发该服务，请使用下方的迁移步骤。

```sh
sudo cronly service add backup --daily 03:00
cronly service list
sudo cronly service run backup --wait
cronly service status backup
sudo cronly service logs backup --tail 20
```

`service add`、`service list` 和 `service migrate` 成功时返回 JSON。`service list` 提供每个定时器的下次触发时间，`service status` 提供最近一次执行的结果。`--wait` 适用于 `Type=oneshot` 服务。对于其他服务类型，可用 `sudo cronly service run backup` 请求启动。注册、删除定时器和应用迁移需要 root 权限。启动服务和读取 journal 取决于系统权限。

`--daily` 使用服务器的本地时间。若要指定秒或时区，请使用 systemd 日历表达式。对同一服务再次执行 `add` 会替换整个计划。

```sh
sudo cronly service add backup --on-calendar '*-*-* 03:00:05 Asia/Seoul'
```

新定时器的默认设置为 `--accuracy 1s` 和 `--persistent true`，因此 systemd 可在激活定时器时补执行一次错过的计划。如需更改，可在 `service add` 后附加 `--accuracy 10s --persistent false`。更新时会保留省略的设置，已停止的定时器也会保持停止状态。如需只删除计划并保留服务，运行 `sudo cronly service remove backup`。

迁移现有定时器前，可先预览替换清单，再应用迁移。

```sh
cronly service migrate report.timer archive.timer --dry-run
sudo cronly service migrate report.timer archive.timer
```

可迁移的日历定时器须位于 `/etc/systemd/system`，已启用并处于活动状态，没有 drop-in 配置，且没有其他定时器触发同一服务。Cronly 保留日历表达式、时区、精度和补执行设置。应用结果中的 `backup` 字段指向 `/var/lib/cronly` 下存放原始定义的目录。Cronly 先停用旧定时器，再启用新定时器。如果启用失败，会尝试恢复原始定义。正在执行的服务会继续运行。

### macOS · launchd

每个任务对应一个 `~/Library/LaunchAgents/com.fureweb.cronly.<id>.plist` 文件，在用户的图形登录会话中运行。`--reboot` 任务在注册、重新注册和登录时运行。睡眠期间错过的日历计划可能在唤醒时合并执行一次。日历组合超过 4,096 个，或日期与星期的组合条件无法由 launchd 准确表达（例如 `0 0 */2 * 1`）时，Cronly 会在注册时报错。

### Windows · 任务计划程序

任务在注册用户登录期间运行。`--reboot` 在下次登录时执行。JavaScript 使用 Node.js，`.exe` 直接执行。其他已安装的解释器可以通过 `--runtime` 指定。

任务在后台运行，不弹出控制台窗口，并返回脚本的退出码。共享启动脚本保存在 `%LOCALAPPDATA%\Cronly\windows-launcher-v1.js`。如果策略禁用了 Windows Script Host，`add` 会在注册前停止，`doctor` 会显示相应的注册表设置。

PowerShell 会在执行计划中的 `.ps1` 时应用执行策略。策略为 `Restricted` 时，即使任务注册成功，脚本也会被阻止运行，日志中可能出现 `UnauthorizedAccess`。前面的 JavaScript 示例在此策略下也能运行。[Windows PowerShell 执行策略](https://learn.microsoft.com/zh-cn/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)

```powershell
Get-ExecutionPolicy
cronly.cmd add .\report.mjs --name weekday-report --weekdays --at 09:00
```

同时限制日期和星期的 cron 表达式，以及需要超过 48 个触发器的计划，均无法注册。日志默认追加到 `%USERPROFILE%\.cronly\logs\<id>.log`。

如果在任务计划程序中修改了触发器、操作、运行账户、电池设置、时间限制或并发策略，`doctor` 会显示相应的任务名。请检查定义，确认属于 Cronly 后用 `cronly remove --id <id>` 删除并重新注册。

### 可选的 cron 后端

如果系统有用户 crontab 和执行它的 cron 调度器，可设置 `CRONLY_BACKEND=cron`。Cronly 管理用户 crontab 中带有自身标记的任务块。在 Linux 上，如果能读取进程列表，`doctor` 也会检查 cron 守护进程。

Cronly 会依次处理自己对 crontab 的更改。如果也在用 `crontab -e` 编辑，请先结束编辑，再用 Cronly 添加或移除任务。cron 后端生成的单条命令最多为 999 字节。

## 脚本环境与日志

- 每个任务都从**脚本所在目录**启动，`./config.json` 等相对路径从该目录解析。
- **JavaScript 文件**（`.js`、`.mjs` 和 `.cjs`）使用执行 `add` 的 Node.js。在 Unix 上，`.sh` 文件按首行的解释器声明（例如 `#!/bin/bash`）运行。没有声明时使用 `/bin/sh`。其他解释器可用 `--runtime python3` 等方式指定。要直接启动具有执行权限的文件，请使用 `--runtime exec`。对于 `#!/bin/bash -e` 这样的声明，请为脚本添加执行权限，以保留解释器选项。
- Unix 任务的 **PATH** 依次包含注册时所用 Node.js 的目录、`/usr/bin` 和 `/bin`。如果移除了那个版本的 Node.js，请用新版本重新注册任务。 Windows 会在继承的 PATH 开头添加 Node.js 所在的目录。
- 注册时会显示**日志路径**。标准输出和标准错误都会追加到 `~/.cronly/logs/<id>.log`。注册时设置 `CRONLY_HOME` 可将日志写入 `$CRONLY_HOME/logs/`，任务仍由同一用户的调度器管理。日志轮转需自行配置。

## 查看和删除任务

| 命令 | 作用 |
| --- | --- |
| `cronly list` | 列出任务 ID、名称、计划、路径和运行时。 |
| `cronly list --json` | 以 JSON 查看脚本注册列表。 |
| `cronly run --name weekday-report` | 执行一次已注册的任务。 |
| `cronly run --name weekday-report --wait` | 等待本次执行结束，以 JSON 获取结果。 |
| `cronly status --name weekday-report` | 查询最近一次执行的结果，不会启动任务。 |
| `cronly logs --name weekday-report --tail 20` | 输出任务日志的最后 20 行。 |
| `cronly print` | 输出受管理的 systemd 单元、LaunchAgent plist、Windows 任务 XML 或 crontab 任务块的原文。 |
| `cronly doctor` | 检查调度器状态、脚本和运行时的权限，以及日志路径。检查失败时返回退出码 1。 |
| `cronly remove ./report.mjs` | 删除这个文件的任务注册。 |
| `cronly remove --id 68b547a7` | 按 `list` 中显示的 ID 删除任务注册。 |

要检查上方 Linux 示例的定时器状态和最近的脚本输出，可运行以下命令。

```bash
systemctl --user status cronly-68b547a7.timer
cronly logs --id 68b547a7 --tail 20
```

用 `cronly --lang zh --help` 查看脚本命令的中文帮助，用 `cronly service --help` 查看 Linux 系统服务命令。支持的语言代码为 `en`、`ko`、`ja` 和 `zh`。可通过 `CRONLY_LANG` 设置默认语言。

## 开发与测试

无需全局安装即可用 `npx @fureweb/cronly@2.2.0 --help` 查看帮助。要从本地检出的代码安装，请依次运行 `npm pack` 和 `npm install --global ./fureweb-cronly-2.2.0.tgz`。

Linux、macOS 和 Windows CI 使用 `.nvmrc` 固定的 Node.js LTS 版本。Linux 还会使用最低支持版本 14.8.0 运行真实的 systemd 集成测试。本地检查覆盖率时请使用固定的 LTS 版本。

```bash
npm ci
npm test
npm run test:coverage
```

集成测试使用真实的调度器。Linux 用户会话中运行 `npm run test:systemd`，macOS 图形会话中运行 `npm run test:launchd`。要测试 cron，请使用测试账户的 crontab 运行 `npm run test:integration`。

在已登录的 Windows 会话中，`npm.cmd test` 和 `npm.cmd run test:windows` 运行同一组任务计划程序测试。测试等待 1 分钟的定时触发器启动 JavaScript，随后按任务名称运行本地未签名的 `.ps1`。在 `Restricted` 策略下，即使 JavaScript 检查通过，最后一项 PowerShell 检查仍会失败。

## 许可证

[MIT](../LICENSE)
