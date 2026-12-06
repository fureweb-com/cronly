# Cronly 2.1.1

[![npm version](https://img.shields.io/npm/v/%40fureweb%2Fcronly?logo=npm)](https://www.npmjs.com/package/@fureweb/cronly)
[![license](https://img.shields.io/github/license/fureweb-com/cronly)](https://github.com/fureweb-com/cronly/blob/main/LICENSE)
[![tests](https://github.com/fureweb-com/cronly/actions/workflows/ci.yml/badge.svg)](https://github.com/fureweb-com/cronly/actions/workflows/ci.yml)
[![coverage](https://codecov.io/github/fureweb-com/cronly/graph/badge.svg?branch=main)](https://app.codecov.io/github/fureweb-com/cronly)

[English](./README.md) | [한국어](./README.ko.md) | **日本語** | [中文](./README.zh.md)

Cronly は、**Linux の systemd ユーザータイマー**、**macOS の launchd LaunchAgent**、**Windows 標準のタスク スケジューラ**でスクリプトを定期実行します。`run --wait` を使うと、登録したスクリプトをすぐに実行し、その状態と終了コードを JSON で確認できます。実行時に依存する npm パッケージもありません。

すでに Linux でジョブを登録している場合は、[1.x の cron ジョブを systemd に移行する手順](#migration)を確認してください。

## インストールと最初のジョブ

Node.js 14.8.0 以降が必要です。Windows では以下の例をコマンド プロンプトで実行してください。`--wait` を使うには、タスク スケジューラで **すべてのタスク履歴を有効にする** を選びます。

```bash
npm install --global @fureweb/cronly@2.1.1
cronly --version
```

`cronly --version` で `2.1.1` と表示されます。スクリプトを保管する空のディレクトリに、次の1行を `report.mjs` として保存します。

```js
console.log(new Date().toISOString())
```

同じディレクトリで、現地時刻の平日午前9時にスクリプトを実行するよう登録し、その場で一度実行して結果を確認します。

```bash
cronly add ./report.mjs --name weekday-report --weekdays --at 09:00
cronly run --name weekday-report --wait
```

以下は Linux での JSON 出力例です。`state` が `succeeded`、`exitCode` が `0` なら、スクリプトは正常に終了しています。`runId` は実行ごとに変わります。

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

スクリプトが出力した UTC 時刻は `cronly logs --name weekday-report` で確認できます。以下の例をすべて試したら、`cronly remove --name weekday-report` で予定を削除します。

## Cronly の更新

次のリリースから `cronly update` を使えます。2.1.1 以前のバージョンをお使いの場合は、新しいリリースの公開後に `npm install --global @fureweb/cronly@latest` で更新してください。

`cronly update` を実行すると、npm の最新版をすぐに確認できます。対話型の端末では、`cronly` を単独で実行したときやスクリプト管理コマンドが成功した後にも、現地の日付で1日1回確認します。新しいバージョンがあれば現在のバージョンと併せて表示します。`y` を入力すると使用中の npm グローバルインストールを表示されたバージョンに更新し、Enter を押すと見送ります。

自動化では `cronly update --json` で、インストールせずに `currentVersion`、`latestVersion`、`updateAvailable` を取得できます。パイプ、CI、サービス操作、ヘルプ、バージョン表示、機械可読な出力では自動確認を省略します。端末でも自動確認を無効にするには `CRONLY_NO_UPDATE_CHECK=1` を設定してください。プロジェクトの依存関係、ソースのチェックアウト、`npx` で実行した場合は、元のインストール方法で更新してください。

## 実行環境

| プラットフォーム | 必要なシステム機能 |
| --- | --- |
| Linux | systemd 237 以降のユーザーマネージャー、`systemctl --user`、`/bin/sh`、`--wait` に必要な `busctl` |
| macOS | GUI ログインセッション、`launchctl`、旧ジョブの確認に使う標準の `crontab` |
| Windows | サインイン中のユーザー、タスク スケジューラ サービス、Windows PowerShell 5.1、Windows Script Host（JScript） |
| cron を選ぶ場合（Unix） | `crontab`、稼働中の cron スケジューラー、`/bin/sh` |

Linux では systemd のユーザーマネージャーが動いていれば、Cronie や `crontab` をインストールする必要はありません。PowerShell の実行ポリシーで npm の起動スクリプトがブロックされる場合は、`npm.cmd`、`npx.cmd`、`cronly.cmd` を使います。

## 名前付きの予定

同じスクリプトに複数の予定を登録できます。名前は大文字と小文字を区別し、ユーザーが選択したスケジューラー内で一意です。長さは1～64文字で、Unicode の文字または数字で始めます。2文字目以降は `.`、`_`、`-` も使えます。

同じファイルと名前で `add` を再実行すると、その予定が更新されます。同じファイルへのシンボリックリンクも認識されます。名前を省略した登録には独立した予定が作られます。`run`、`status`、`logs`、`remove` にはパス、`--name`、`--id` のいずれか一つを指定します。一つのパスに複数の予定がある場合は名前か ID で選択してください。

```sh
cronly add ./report.mjs --name weekday-report --weekdays --at 10:00
cronly add ./report.mjs --name weekend-report --weekends --at 11:00
cronly list
cronly remove --name weekend-report
```

## スクリプトやエージェントから使う

先ほど登録した `weekday-report` を登録時と同じ OS アカウントとバックエンドで操作します。`backup.service` など既存の Linux サービスには[システムサービス用コマンド](#system-services)を使います。

```sh
cronly list --json
cronly run --name weekday-report --wait --timeout 30
cronly status --name weekday-report
cronly logs --name weekday-report --tail 20
```

`list --json` は選択したバックエンドのスクリプト登録を配列で返します。`valid` が `true` の項目の `id` を `--id` に、または名前を `--name` に渡します。登録がない場合は `[]` です。

`run --wait` と `status` はそれぞれ標準出力に JSON オブジェクトを 1 件出力します。`target` はスクリプトの登録 ID または `.service` を含むユニット名、`runId` は個別の実行の ID です。`status` はタイマー起動を含む直近の実行を返します。同じ対象で `null` でない `runId` が一致すると、同じ実行だと確認できます。 取得できない終了コードとシグナルは `null` です。

たとえば Linux のスクリプトが終了コード 7 を返したときの結果です。

```json
{"schemaVersion":1,"backend":"systemd","target":"68b547a7","state":"failed","runId":"407e4a52bb2f4ddb813fcdb2b8944a91","exitCode":7,"signal":null}
```

| `state` | 意味と次の操作 |
| --- | --- |
| `requested` | ネイティブスケジューラーが `run --json` を受理し、`runId` は `null` です。個別の実行の結果が必要な場合は、起動時に `--wait` を使います。 |
| `running` | 実行中です。しばらくしてから `status` を確認します。 |
| `succeeded` | スケジューラーが成功を確認しました。`run --wait` は 0 で終了します。 |
| `failed` | プロセスまたはアクションの終了コード `exitCode`、または終了シグナル番号 `signal` を確認します。待機は終了コードが 1～255 ならその値、それ以外は 1 を返します。 |
| `timeout` | 待機時間を超え、CLI は 124 で終了します。ジョブは後で完了することがあります。再実行の前に `status` を確認します。 |
| `unknown` | 結果が保持されていないか、今回の実行を特定できません。待機は 1 で終了します。再試行の前にログを確認します。 |

`--timeout` は `--wait` と組み合わせ、1～86400 秒の整数で指定します。既定値は 60 秒です。`status` は照会が成功すればどの状態でも 0 で終了します。`run --wait` が 0 以外でも、標準出力に実行結果があるか確認してください。JSON モードのコマンドエラーは標準エラーに `{"error":{"code":"…","message":"…"}}` を出力します。`ALREADY_RUNNING` なら `status`、`NOT_FOUND` なら `list --json` または `service list` を確認します。

Linux は `busctl` で起動を追跡し、サービスに設定された成功終了コードを反映します。

Windows の `--wait` にはタスク スケジューラの **すべてのタスク履歴を有効にする** が必要です。無効なら起動前に `HISTORY_DISABLED` を返します。新しい実行がタスクの最終結果を上書きすると、以前に失敗した実行の `exitCode` が `null` になることがあります。

任意の Unix cron バックエンドでは、手動実行に登録時のディレクトリ、ランタイム、PATH と呼び出し元のその他の環境変数を使います。cron の `run --json` はスクリプトの終了を待ち、`status` は `unknown` を返します。

スクリプトの出力は登録したログに追記します。ログが未設定の旧 cron ジョブでは、JSON モード時にスクリプトの出力を破棄します。スクリプトのバックエンドは `CRONLY_BACKEND` に `systemd`、`launchd`、`windows`、`cron` のいずれかを指定します。

<a id="migration"></a>

## Linux の 1.x cron ジョブを systemd に移行する

CLI をアップグレードしても、登録済みのジョブはユーザーの crontab に残ります。移行が終わるまで cron を稼働させてください。systemd のユーザーマネージャーがない環境では、Cronly のコマンドに `CRONLY_BACKEND=cron` を指定して引き続き cron を使えます。

1. ジョブを登録したユーザーで systemd のユーザーマネージャーに接続できることを確認します。既存の Cronly ジョブを表示し、各スクリプトのパス、スケジュール、ランタイムを控えます。

   ```bash
   systemctl --user list-timers --all
   CRONLY_BACKEND=cron cronly list
   CRONLY_BACKEND=cron cronly print
   ```

2. ジョブを1件ずつ移行します。以下は平日9時に Node.js で `report.mjs` を実行していた場合の例です。控えておいたパス、スケジュール、ランタイムに合わせて置き換えてください。同じファイルが cron に登録されている間は、Cronly が systemd への二重登録を防ぎます。

   ```bash
   CRONLY_BACKEND=cron cronly remove ./report.mjs &&
     CRONLY_BACKEND=systemd cronly add ./report.mjs --schedule '0 9 * * 1-5' --runtime node
   ```

   新しいジョブを登録できなかった場合は、控えた設定を使って `CRONLY_BACKEND=cron cronly add` で cron ジョブを復元できます。

3. 登録内容と次回の実行時刻を確認します。systemd の `doctor` は cron に残っているジョブを参考情報として表示します。cron パッケージを削除する場合は、`crontab -l` に手動登録のジョブが残っていないか、このマシンのほかのジョブが cron を使っていないかも確認してください。

   ```bash
   CRONLY_BACKEND=systemd cronly list
   systemctl --user list-timers --all 'cronly-*.timer'
   CRONLY_BACKEND=systemd cronly doctor
   ```

## スケジュールの指定

`add` 1回につき1つのスケジュールを指定します。時刻はスケジューラーの現地時刻で、時と分を2桁ずつ `HH:MM` で指定します。曜日には `sun`、`mon`、`tue`、`wed`、`thu`、`fri`、`sat` を使います。

| スケジュール | オプション |
| --- | --- |
| 毎日 08:00 | `--daily 08:00` |
| 4時間ごと | `--every-hours 4` |
| 10分ごと | `--every-minutes 10` |
| 毎週土曜 10:00 | `--weekly sat --at 10:00` |
| 月・水・金の 09:00 | `--days mon,wed,fri --at 09:00` |
| 平日 09:00 | `--weekdays --at 09:00` |
| 週末 10:00 | `--weekends --at 10:00` |
| 毎月15日 09:00 | `--schedule "0 9 15 * *"` |
| 起動時（タイミングは下記の環境別の説明を参照） | `--reboot` |

`--every-hours` には **1、2、3、4、6、8、12**、`--every-minutes` には **1、2、3、4、5、6、10、12、15、20、30** を指定できます。1日または1時間を等間隔に分けられる値です。それ以外は、分・時・日・月・曜日の順に書いた式を引用符で囲み、`--schedule` に渡します。数値フィールドはワイルドカード、リスト、範囲、ステップに対応します。別名には `@hourly`、`@daily`、`@weekly`、`@monthly`、`@yearly`、`@annually`、`@reboot` が使えます。

## スケジューラーごとの動作

### Linux · systemd

ジョブを所有するユーザーで `systemctl --user list-timers --all` を実行すると、そのセッションからユーザーマネージャーに接続できるか確認できます。SSH や CI のセッションでも同じ手順を使えます。

ジョブごとに `cronly-<id>.service` と `cronly-<id>.timer` を作成します。保存先は `~/.config/systemd/user/` で、`XDG_CONFIG_HOME` に絶対パスを設定した場合は `$XDG_CONFIG_HOME/systemd/user/` です。カレンダータイマーは登録と同時に次の実行を待ちます。その時刻に前回のサービスがまだ動いていれば、その回はスキップします。

ユニットファイルの片方が欠けている、または変更された場合は、元の `add` コマンドで修復するか、`cronly remove --id <id>` で削除できます。所有元を確認できないファイルは保持されます。元のユニットが片方だけ残っていても、名前またはスクリプトのパスでログを表示したり登録を削除したりできます。

`--reboot` ジョブの初回実行は **次にユーザーマネージャーが起動したとき** です。サーバーの起動時からログアウト後もジョブを動かすには、対象のアカウントで `loginctl enable-linger "$USER"` を実行して linger を有効にします。

<a id="system-services"></a>

### Linux · 既存のシステムサービス

`cronly service` は Linux のシステムマネージャーにインストール済みのサービスに予定を追加します。例のユニットは `systemctl --system cat backup.service` で確認できます。別のサービスを使う場合は `backup` をその名前に置き換えてください。実行ユーザー、権限、環境ファイル、ジャーナルは既存のサービス設定を引き継ぎます。すでに別のタイマーで起動している場合は、下記の移行手順を使います。

```sh
sudo cronly service add backup --daily 03:00
cronly service list
sudo cronly service run backup --wait
cronly service status backup
sudo cronly service logs backup --tail 20
```

`service add`、`service list`、`service migrate` は成功時に JSON を返します。`service list` でタイマー別の次回予定、`service status` で直近の実行結果を確認できます。`--wait` は `Type=oneshot` のサービスで使えます。他の型のサービスは `sudo cronly service run backup` で起動を要求できます。タイマーの登録・削除と移行の適用には root 権限が必要です。サービスの起動とジャーナルの閲覧にはシステムの権限設定が適用されます。

`--daily` はサーバーの現地時刻を使います。秒やタイムゾーンを指定するには systemd のカレンダー式を使います。同じサービスにもう一度 `add` すると、予定全体を置き換えます。

```sh
sudo cronly service add backup --on-calendar '*-*-* 03:00:05 Asia/Seoul'
```

新規タイマーの既定値は `--accuracy 1s` と `--persistent true` です。有効化時に systemd が逃した予定を 1 回実行できます。変更する場合は `service add` に `--accuracy 10s --persistent false` のように指定します。更新時に省略した設定と、停止中のタイマーの状態は維持されます。予定だけを削除しサービスを残すには `sudo cronly service remove backup` を使います。

既存のタイマーを移行する場合は、置き換え対象を確認してから適用します。

```sh
cronly service migrate report.timer archive.timer --dry-run
sudo cronly service migrate report.timer archive.timer
```

移行の対象は `/etc/systemd/system` にあり、有効かつ稼働中で、ドロップインがなく、同じサービスを起動する他のタイマーがないカレンダータイマーです。カレンダー式、タイムゾーン、精度、未実行分の扱いを保持します。適用結果の `backup` が `/var/lib/cronly` 以下のバックアップ先を示します。旧タイマーを停止してから後継タイマーを有効にし、有効化に失敗した場合は元の定義の復元を試みます。実行中のサービスはそのまま動作します。

### macOS · launchd

ジョブごとに `~/Library/LaunchAgents/com.fureweb.cronly.<id>.plist` を作成し、ユーザーの GUI ログインセッションで実行します。`--reboot` は登録時、再登録時、ログイン時に実行されます。スリープ中に逃したカレンダーの予定は、復帰時の1回にまとめられる場合があります。カレンダーの組み合わせが4,096個を超える場合や、`0 0 */2 * 1` のように日付と曜日の条件を launchd で正確に表せない場合は、登録時にエラーになります。

### Windows · タスク スケジューラ

タスクは登録したユーザーのログイン中に実行されます。`--reboot` は次回のログイン時に実行されます。JavaScript は Node.js で起動し、`.exe` は直接実行します。別のインタープリターはインストール後に `--runtime` で指定できます。

タスクはコンソールを表示せず、スクリプトの終了コードを返します。共通のランチャーは `%LOCALAPPDATA%\Cronly\windows-launcher-v1.js` に保存されます。ポリシーで Windows Script Host が無効な場合、`add` は登録前に停止し、`doctor` は該当するレジストリ設定を表示します。

PowerShell は、予約した `.ps1` の実行時に実行ポリシーを適用します。`Restricted` の場合、タスクの登録に成功しても実行がブロックされ、ログに `UnauthorizedAccess` が記録されることがあります。上の JavaScript の例はこのポリシーでも動作します。[Windows PowerShell の実行ポリシー](https://learn.microsoft.com/ja-jp/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)

```powershell
Get-ExecutionPolicy
cronly.cmd add .\report.mjs --name weekday-report --weekdays --at 09:00
```

日付と曜日の両方を制限する cron 式や、48 個を超えるトリガーを必要とする予定は登録できません。既定のログは `%USERPROFILE%\.cronly\logs\<id>.log` に追記します。

タスク スケジューラでトリガー、操作、実行アカウント、バッテリー設定、時間制限、重複実行の扱いが変更されると、`doctor` は該当するタスク名を表示します。内容を確認し、Cronly 所有のタスクなら `cronly remove --id <id>` で削除してから再登録してください。

### cron を選ぶ場合

ユーザーの crontab とそれを実行するスケジューラーがある環境で `CRONLY_BACKEND=cron` を指定します。Cronly はユーザーの crontab のうち、自身のマーカーで囲んだブロックを管理します。Linux では `doctor` がプロセス一覧を参照できる場合、cron デーモンも確認します。

Cronly による crontab の変更は順番に処理されます。`crontab -e` でも編集する場合は、その編集を終えてから Cronly でジョブを追加・削除してください。cron バックエンドで生成できるコマンドは1行999バイトまでです。

## 実行環境とログ

- **スクリプトのあるディレクトリ**で実行するので、`./config.json` などの相対パスはそこを基準に解決されます。
- **JavaScript ファイル**（`.js`、`.mjs`、`.cjs`）は `add` を実行した Node.js を使います。Unix の `.sh` は先頭の shebang（例：`#!/bin/bash`）に従い、指定がなければ `/bin/sh` で実行します。ほかのインタープリターは `--runtime python3` のように指定し、実行権限のあるファイルを直接起動するには `--runtime exec` を使います。 `#!/bin/bash -e` のような shebang のオプションも適用するには、スクリプトに実行権限を付けてください。
- Unix のジョブの **PATH** は登録時に使った Node.js のディレクトリ、`/usr/bin`、`/bin` の順です。その Node.js を削除した場合は、新しいバージョンでジョブを再登録してください。 Windows では継承した PATH の先頭に Node.js のディレクトリを追加します。
- 登録時に **ログのパス** を表示します。標準出力と標準エラーは `~/.cronly/logs/<id>.log` に追記されます。登録時に `CRONLY_HOME` を設定すると、ログの保存先は `$CRONLY_HOME/logs/` になります。ジョブは同じユーザーのスケジューラーで管理されます。ログローテーションは別途設定してください。

## ジョブの確認と削除

| コマンド | 動作 |
| --- | --- |
| `cronly list` | ジョブの ID、名前、スケジュール、パス、ランタイムを表示します。 |
| `cronly list --json` | スクリプトの登録一覧を JSON で取得します。 |
| `cronly run --name weekday-report` | 登録済みジョブを一度実行します。 |
| `cronly run --name weekday-report --wait` | 今回の実行の完了を待ち、結果を JSON で取得します。 |
| `cronly status --name weekday-report` | ジョブを起動せず、直近の実行結果を取得します。 |
| `cronly logs --name weekday-report --tail 20` | ジョブログの末尾 20 行を表示します。 |
| `cronly print` | 管理中の systemd ユニット、LaunchAgent の plist、Windows タスクの XML、または crontab ブロックの内容を表示します。 |
| `cronly doctor` | スケジューラーの状態、スクリプトとランタイムの権限、ログのパスを確認します。問題があれば終了コード 1 を返します。 |
| `cronly remove ./report.mjs` | このファイルの登録を削除します。 |
| `cronly remove --id 68b547a7` | `list` で確認した ID の登録を削除します。 |

上の Linux ジョブのタイマーの状態と直近の実行ログは、次のコマンドで確認できます。

```bash
systemctl --user status cronly-68b547a7.timer
cronly logs --id 68b547a7 --tail 20
```

スクリプトの日本語ヘルプは `cronly --lang ja --help`、Linux システムサービスのヘルプは `cronly service --help` で表示できます。言語コードは `en`、`ko`、`ja`、`zh` です。既定の言語は `CRONLY_LANG` で指定できます。

## 開発とテスト

グローバルにインストールせずにヘルプを確認するには、`npx @fureweb/cronly@2.1.1 --help` を実行します。チェックアウトしたディレクトリからインストールするには、`npm pack`、`npm install --global ./fureweb-cronly-2.1.1.tgz` の順に実行します。

Linux、macOS、Windows の CI では `.nvmrc` に固定した Node.js LTS 版を使います。Linux では最低サポート版の 14.8.0 でも実際の systemd 統合テストを実行します。ローカルのカバレッジ検査には固定された LTS 版を使ってください。

```bash
npm ci
npm test
npm run test:coverage
```

結合テストは実際のスケジューラーを使います。Linux のユーザーセッションでは `npm run test:systemd`、macOS の GUI セッションでは `npm run test:launchd`、cron の検証にはテスト用ユーザーの crontab で `npm run test:integration` を実行してください。

Windows のログインセッションでは、`npm.cmd test` と `npm.cmd run test:windows` は同じタスク スケジューラのテストを実行します。1分間隔のトリガーで JavaScript が実行されるのを待ち、次に署名のないローカルの `.ps1` をジョブ名で実行します。`Restricted` の場合、JavaScript の検査が通っても最後の PowerShell の検査で失敗します。

## ライセンス

[MIT](./LICENSE)
