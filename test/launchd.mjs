import { checkNamedJobs } from './named-jobs.mjs'
import assert from 'assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { getBackend } from '../lib/backend.mjs'
import { compileLaunchdSchedule, MAX_CALENDAR_INTERVALS } from '../lib/launchd-schedule.mjs'
import { buildLaunchdPlist, getLaunchdDir, getLaunchdDomain, LABEL_PREFIX, launchdConfig, readLaunchdEntries, readLaunchdJobs, runLaunchctl } from '../lib/launchd.mjs'
import { add, list, print, remove, doctor, findEntryIssues } from '../lib/commands.mjs'
import { buildBlock, makeId } from '../lib/entry.mjs'
import { withLaunchdSandbox } from './helpers/launchd-sandbox.mjs'

export async function runLaunchdTests({ test, testAsync, captureLogs, withPatchedVersion }) {
  await testAsync('launchd identifies completions by load and run count, including short jobs and signals', () => withLaunchdSandbox(async ctx => {
    const file = ctx.script()
    assert.equal(ctx.cli(['add', file, '--daily', '15:00']).status, 0)
    const state = ctx.state()
    const [label] = Object.keys(state)
    const base = '\tstate = not running\n\truns = 1\n\tresource coalition = {\n\t\tID = 12\n\t}'
    const next = base.replace('runs = 1', 'runs = 2')
    const set = (before, after) => {
      state[label].runView = before
      state[label].nextView = after
      ctx.setState(state)
    }
    const start = () => ctx.cli(['run', file, '--wait', '--timeout', '1'])
    for (const [after, expected, code] of [
      [next + '\n\tlast exit code = 0', 'succeeded', 0],
      [next + '\n\tlast exit code = 7', 'failed', 7],
      [next + '\n\tlast terminating signal = Terminated: 15', 'failed', 1],
      [next, 'unknown', 1], [base, 'timeout', 124],
      [next.replace('runs = 2', 'runs = 3'), 'unknown', 1],
      [next.replace('ID = 12', 'ID = 99'), 'unknown', 1],
      [next + '\n\tpid = 999', 'unknown', 1],
      [next + '\n\tpid = 4321', 'timeout', 124],
    ]) {
      set(base, after)
      const proc = start()
      assert.equal(proc.status, code, proc.stderr)
      assert.equal(JSON.parse(proc.stdout).state, expected)
    }
    set('\tstate = not running\n\truns = 0', next.replace('runs = 2', 'runs = 1').replace('ID = 12', ''))
    assert.equal(JSON.parse(start().stdout).state, 'unknown')
    set(base + '\n\tpid = 4321')
    assert.equal(JSON.parse(start().stderr).error.code, 'ALREADY_RUNNING')
    set(base)
    state[label].throttle = true
    ctx.setState(state)
    assert.equal(start().status, 124)
    delete state[label].throttle
    set(base)
    process.env.LAUNCHD_TEST_FAIL = 'kickstart'
    try { assert.match(JSON.parse(start().stderr).error.message, /operation denied/) }
    finally { delete process.env.LAUNCHD_TEST_FAIL }
    set('\tstate = waiting')
    assert.equal(JSON.parse(start().stderr).error.code, 'RESULT_UNAVAILABLE')
    set(base + '\n\tlast exit code = 7')
    const status = ctx.cli(['status', file])
    assert.equal(status.status, 0)
    assert.equal(JSON.parse(status.stdout).runId, '00000000-0000-4000-9000-000000000001/12/1')
    set('\tstate = spawn scheduled')
    assert.equal(JSON.parse(ctx.cli(['status', file]).stdout).state, 'running')
    assert.equal(JSON.parse(ctx.cli(['run', file, '--json']).stdout).state, 'requested')
    writeFileSync(join(ctx.agents, 'com.fureweb.cronly.broken.plist'), 'broken')
    const broken = JSON.parse(ctx.cli(['list', '--json']).stdout).find(job => !job.valid)
    assert.deepEqual([broken.name, broken.path, broken.schedule, broken.runtime], [null, null, null, null])
    const sysctl = join(ctx.dir, 'bin', 'sysctl')
    for (const command of ['echo invalid', 'exit 1']) {
      writeFileSync(sysctl, '#!/bin/sh\n' + command + '\n')
      assert.equal(JSON.parse(ctx.cli(['status', file]).stderr).error.code, 'RESULT_UNAVAILABLE')
    }
  }))

  await testAsync('launchd: independent named schedules', () => withLaunchdSandbox(ctx => checkNamedJobs(ctx.script(), captureLogs)))
  await testAsync('launchd: kickstart a registered job and read its original log', () => withLaunchdSandbox(async ctx => {
    const file = ctx.script()
    await captureLogs(() => add(file, { schedule: '@daily', name: 'report' }))
    assert.equal(ctx.cli(['run', '--name', 'report']).status, 0)
    assert.match(ctx.calls(), /kickstart/)
    const [job] = readLaunchdJobs()
    writeFileSync(job.logPath, 'launchd output')
    assert.equal(ctx.cli(['logs', '--id', job.id]).stdout, 'launchd output')
    process.env.LAUNCHD_TEST_PRINT_PATH = join(ctx.dir, 'other.plist')
    try {
      assert.match(ctx.cli(['run', file]).stderr, /not loaded/)
    } finally {
      delete process.env.LAUNCHD_TEST_PRINT_PATH
    }
    ctx.setState({})
    assert.match(ctx.cli(['run', file]).stderr, /not loaded/)
    writeFileSync(job.plistPath, job.raw + 'edited')
    assert.match(ctx.cli(['run', '--id', job.id]).stderr, /damaged registration/)
  }))
  test('scheduler: macOS 기본 launchd·Linux 기본 systemd·다른 환경 기본 cron 및 명시 선택·잘못된 값 검증', () => {
    assert.equal(getBackend('darwin', {}), 'launchd'); assert.equal(getBackend('linux', {}), 'systemd')
    assert.equal(getBackend('freebsd', {}), 'cron')
    assert.equal(getBackend('darwin', { CRONLY_BACKEND: 'cron' }), 'cron')
    assert.throws(() => getBackend('linux', { CRONLY_BACKEND: 'invalid' }), /Unsupported scheduler/)
    assert.equal(getLaunchdDir({}), join(homedir(), 'Library', 'LaunchAgents'))
  })
  test('launchd 일정: 간편 스케줄과 모든 alias를 네이티브 달력으로 변환', () => {
    const samples = {
      '0 8 * * *': [{ Minute: 0, Hour: 8 }], '0 9 * * 1-5': [1,2,3,4,5].map(Weekday=>({Minute:0,Hour:9,Weekday})),
      '0 0 * * 7': [{Minute:0,Hour:0,Weekday:0}], '* * * * *': [{}],
      '@yearly': [{Minute:0,Hour:0,Day:1,Month:1}], '@annually': [{Minute:0,Hour:0,Day:1,Month:1}],
      '@monthly': [{Minute:0,Hour:0,Day:1}], '@weekly': [{Minute:0,Hour:0,Weekday:0}],
      '@daily': [{Minute:0,Hour:0}], '@hourly': [{Minute:0}],
    }
    for(const [schedule,calendar] of Object.entries(samples)) assert.deepEqual(compileLaunchdSchedule(schedule),{calendar})
    assert.deepEqual(compileLaunchdSchedule('@reboot'),{runAtLoad:true})
    assert.equal(compileLaunchdSchedule('0-30/15 0,12 * * *').calendar.length,6)
    assert.equal(compileLaunchdSchedule('*/15 * * * *').calendar.length,4)
    assert.equal(compileLaunchdSchedule('* * * * 0,7').calendar.length,1)
  })
  test('launchd 일정: 날짜·요일 OR와 전체 범위 의미를 보존하고 부정확한 AND는 거부', () => {
    assert.deepEqual(compileLaunchdSchedule('0 8 1 * 1').calendar,[{Minute:0,Hour:8,Day:1},{Minute:0,Hour:8,Weekday:1}])
    assert.deepEqual(compileLaunchdSchedule('0 8 1-31 * 1').calendar,[{Minute:0,Hour:8}])
    assert.deepEqual(compileLaunchdSchedule('0 8 1 * 0-7').calendar,[{Minute:0,Hour:8}])
    assert.throws(()=>compileLaunchdSchedule('0 0 */2 * 1'),/cannot be represented/)
    assert.throws(()=>compileLaunchdSchedule('0 0 1 * */2'),/cannot be represented/)
    assert.throws(()=>compileLaunchdSchedule('not a cron'),/Invalid cron/)
    assert.throws(()=>compileLaunchdSchedule('*/2 */2 1-15 */2 *'),new RegExp(String(MAX_CALENDAR_INTERVALS)))
    assert.throws(()=>compileLaunchdSchedule('*/2 */2 1 */2 1'),new RegExp(String(MAX_CALENDAR_INTERVALS)))
  })
  await testAsync('launchd CLI: 등록·갱신·조회·출력·진단·삭제와 셸 없는 실행 인자', async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script("a &<>'\"%\\job.mjs")
      assert.equal(ctx.cli(['list']).status,0)
      assert.match(ctx.cli(['print']).stdout,/No managed launchd/)
      let result=ctx.cli(['add',file,'--daily','08:00']);assert.equal(result.status,0,result.stderr)
      const [job]=readLaunchdJobs();assert.equal(job.path,file)
      const config=launchdConfig(job);assert.deepEqual(config.ProgramArguments,[process.execPath,file]);assert.equal(config.RunAtLoad,false)
      assert.equal(config.WorkingDirectory,ctx.dir);assert.equal(config.StandardErrorPath,job.logPath)
      assert.ok(job.raw.includes('&amp;')&&job.raw.includes('&lt;')&&job.raw.includes('&gt;')&&job.raw.includes('&quot;')&&job.raw.includes('&apos;'))
      assert.match(ctx.cli(['list']).stdout,/launchd/);assert.match(ctx.cli(['print']).stdout,/<plist/)
      result=ctx.cli(['add',file,'--reboot','--runtime','exec']);assert.equal(result.status,0,result.stderr)
      assert.deepEqual(launchdConfig(readLaunchdJobs()[0]).ProgramArguments,[file])
      assert.equal(launchdConfig(readLaunchdJobs()[0]).RunAtLoad,true)
      assert.equal(ctx.cli(['doctor']).status,0)
      assert.equal(ctx.cli(['remove','--id',job.id]).status,0)
      assert.deepEqual(ctx.state(),{});assert.deepEqual(readLaunchdJobs(),[])
      assert.equal(ctx.cli(['add',file,'--every-minutes','1']).status,0)
      assert.equal(ctx.cli(['remove',file]).status,0)
      assert.ok(!ctx.calls().includes('crontab writes'))
    })
  })
  await testAsync('launchd: 잘못된 입력과 실행 권한을 등록 전에 거부',async()=>{
    await withLaunchdSandbox(async ctx=>{
      await assert.rejects(()=>add(undefined,{schedule:'@daily'}),/specify a file/)
      await assert.rejects(()=>add('file',{}),/No schedule/)
      await assert.rejects(()=>add(join(ctx.dir,'missing'),{schedule:'@daily'}),/File not found/)
      await assert.rejects(()=>add(ctx.dir,{schedule:'@daily'}),/Not a file/)
      await assert.rejects(()=>add(ctx.script('unknown'),{schedule:'@daily'}),/Cannot infer/)
      await assert.rejects(()=>add(ctx.script('notexec','',0o644),{schedule:'@daily',runtime:'exec'}),/Not executable/)
      await assert.rejects(()=>add(ctx.script('line\njob.mjs'),{schedule:'@daily'}),/newline/)
      assert.equal(ctx.calls(),'')
      await assert.rejects(()=>remove(undefined,{}),/specify a file/)
      await assert.rejects(()=>remove(undefined,{id:'missing'}),/Entry not found for id/)
      await assert.rejects(()=>remove(ctx.script(),{}),/Entry not found for file/)
    })
  })
  await testAsync('launchd: 심볼릭 링크·중복 파일 경로를 대체하고 이전 plist를 제거',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();const alias=join(ctx.dir,'alias.mjs');symlinkSync(file,alias)
      await captureLogs(()=>add(file,{schedule:'@daily'}))
      const old=readLaunchdJobs()[0]
      await captureLogs(()=>add(alias,{schedule:'@hourly'}))
      const jobs=readLaunchdJobs();assert.equal(jobs.length,1);assert.equal(jobs[0].path,alias)
      assert.equal(existsSync(old.plistPath),false);assert.equal(ctx.state()[old.label],undefined)
      await captureLogs(()=>remove(file,{}));assert.deepEqual(readLaunchdJobs(),[])
    })
  })
  await testAsync('launchd: 기존 cron 작업을 숨기거나 중복 등록하지 않음',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();process.env.LAUNCHD_TEST_LEGACY=buildBlock({schedule:'@daily',absolutePath:file,runtime:'node'})
      await assert.rejects(()=>add(file,{schedule:'@daily'}),/Still registered in cron/)
      const listing=await captureLogs(()=>list());assert.ok(listing.logs.some(l=>l.includes('Legacy cron jobs: 1')))
      const printing=await captureLogs(()=>print());assert.ok(printing.logs.some(l=>l.includes('Legacy cron jobs: 1')))
      assert.equal((await captureLogs(()=>doctor())).result,false)
      assert.deepEqual(ctx.state(),{})
    })
  })
  await testAsync('스케줄러 전환: launchd 작업을 cron에 중복 등록하지 않음',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();await captureLogs(()=>add(file,{schedule:'@daily'}))
      process.env.CRONLY_BACKEND='cron'
      await assert.rejects(()=>add(file,{schedule:'@daily'}),/Already registered in launchd/)
      assert.equal(Object.keys(ctx.state()).length,1)
    })
  })
  await testAsync('launchd: 손상된 메타데이터·plist를 안전하게 거부하고 다른 앱 파일은 무시',async()=>{
    await withLaunchdSandbox(async ctx=>{
      assert.deepEqual(readLaunchdJobs(),[]);mkdirSync(ctx.agents)
      writeFileSync(join(ctx.agents,'other.plist'),'unrelated');assert.deepEqual(readLaunchdJobs(),[])
      const file=ctx.script();await captureLogs(()=>add(file,{schedule:'@daily'}));const job=readLaunchdJobs()[0]
      // 신뢰할 수 없는 파일은 작업으로 취급하지 않되, 건너뛴 사실은 알 수 있어야 한다
      const skipped=(raw)=>{
        writeFileSync(job.plistPath,raw);assert.deepEqual(readLaunchdJobs(),[])
        const [entry]=readLaunchdEntries();assert.equal(entry.invalid,true);assert.equal(entry.raw,raw)
        assert.deepEqual([entry.id,entry.label,entry.plistPath],[job.id,job.label,job.plistPath]);return entry
      }
      const withMetadata=(data)=>job.raw.replace(/<!-- cronly:[^ ]+ -->/,`<!-- cronly:${Buffer.from(JSON.stringify(data)).toString('base64')} -->`)
      for(const raw of [job.raw.replace(/<!-- cronly:[^ ]+ -->/,'<!-- invalid -->'),job.raw.replace(/cronly:[^ ]+ /,'cronly:eA== '),withMetadata(null)]){
        const entry=skipped(raw);assert.equal(entry.path,undefined);assert.equal(entry.newer,false)
      }
      assert.equal(skipped(job.raw+'\n').path,file)
      for(const mutation of [{runtimePath:1},{id:'wrong'},{backend:'cron'}]) assert.equal(skipped(withMetadata({...job,...mutation})).path,file)
      assert.equal(skipped(withMetadata({...job,path:'relative.mjs'})).path,'relative.mjs')
      assert.equal(skipped(withMetadata({...job,path:7})).path,undefined)
      // 이 버전이 모르는 형식 번호가 있으면 더 새로운 Cronly가 쓴 파일로 구분한다
      const fields={backend:job.backend,id:job.id,path:job.path,runtime:job.runtime,runtimePath:job.runtimePath,schedule:job.schedule,pathEnv:job.pathEnv,logPath:job.logPath}
      assert.equal(skipped(withMetadata({...fields,format:2})).newer,true)
      assert.equal(skipped(withMetadata({...fields,format:'2'})).newer,false)
      writeFileSync(job.plistPath,job.raw);writeFileSync(join(ctx.agents,`${LABEL_PREFIX}wrong.plist`),job.raw)
      assert.deepEqual(readLaunchdEntries().map(e=>[e.id,!!e.invalid]).sort(),[[job.id,false],['wrong',true]].sort())
      rmSync(join(ctx.agents,`${LABEL_PREFIX}wrong.plist`))
      assert.equal(readLaunchdJobs().length,1)
    })
  })
  test('launchd plist 형식 고정: 이미 설치된 작업이 유효하려면 같은 메타데이터가 항상 같은 파일을 만들어야 함',()=>{
    // 이 출력이 달라지면 기존 사용자의 모든 LaunchAgent가 "변경됨"으로 판정된다.
    // 형식을 바꿀 때는 메타데이터에 format 번호를 넣고, 설치된 파일을 위한 이전 생성기를 남길 것.
    const job={backend:'launchd',id:'a1b2c3d4',path:'/srv/app/report.mjs',runtime:'node',runtimePath:'/usr/local/bin/node',schedule:'0 8 * * *',pathEnv:'/usr/local/bin:/usr/bin:/bin',logPath:'/srv/.cronly/logs/a1b2c3d4.log'}
    const head='<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
    const common='<key>WorkingDirectory</key><string>/srv/app</string><key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/local/bin:/usr/bin:/bin</string></dict><key>StandardOutPath</key><string>/srv/.cronly/logs/a1b2c3d4.log</string><key>StandardErrorPath</key><string>/srv/.cronly/logs/a1b2c3d4.log</string>'
    assert.equal(buildLaunchdPlist(job),head
      +'<!-- cronly:eyJiYWNrZW5kIjoibGF1bmNoZCIsImlkIjoiYTFiMmMzZDQiLCJwYXRoIjoiL3Nydi9hcHAvcmVwb3J0Lm1qcyIsInJ1bnRpbWUiOiJub2RlIiwicnVudGltZVBhdGgiOiIvdXNyL2xvY2FsL2Jpbi9ub2RlIiwic2NoZWR1bGUiOiIwIDggKiAqICoiLCJwYXRoRW52IjoiL3Vzci9sb2NhbC9iaW46L3Vzci9iaW46L2JpbiIsImxvZ1BhdGgiOiIvc3J2Ly5jcm9ubHkvbG9ncy9hMWIyYzNkNC5sb2cifQ== -->\n'
      +'<plist version="1.0"><dict><key>Label</key><string>com.fureweb.cronly.a1b2c3d4</string><key>ProgramArguments</key><array><string>/usr/local/bin/node</string><string>/srv/app/report.mjs</string></array>'
      +common+'<key>RunAtLoad</key><false/><key>StartCalendarInterval</key><array><dict><key>Minute</key><integer>0</integer><key>Hour</key><integer>8</integer></dict></array></dict></plist>\n')
    assert.equal(buildLaunchdPlist({...job,schedule:'@reboot',runtime:'exec',runtimePath:''}),head
      +'<!-- cronly:eyJiYWNrZW5kIjoibGF1bmNoZCIsImlkIjoiYTFiMmMzZDQiLCJwYXRoIjoiL3Nydi9hcHAvcmVwb3J0Lm1qcyIsInJ1bnRpbWUiOiJleGVjIiwicnVudGltZVBhdGgiOiIiLCJzY2hlZHVsZSI6IkByZWJvb3QiLCJwYXRoRW52IjoiL3Vzci9sb2NhbC9iaW46L3Vzci9iaW46L2JpbiIsImxvZ1BhdGgiOiIvc3J2Ly5jcm9ubHkvbG9ncy9hMWIyYzNkNC5sb2cifQ== -->\n'
      +'<plist version="1.0"><dict><key>Label</key><string>com.fureweb.cronly.a1b2c3d4</string><key>ProgramArguments</key><array><string>/srv/app/report.mjs</string></array>'
      +common+'<key>RunAtLoad</key><true/></dict></plist>\n')
  })
  await testAsync('launchd: 변경된 plist 하나가 다른 작업의 조회·등록·삭제·진단과 cron 등록을 막지 않음',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const a=ctx.script('a.mjs'),b=ctx.script('b.mjs'),c=ctx.script('c.mjs')
      await captureLogs(()=>add(a,{schedule:'@daily'}));await captureLogs(()=>add(b,{schedule:'@hourly'}))
      const edited=readLaunchdJobs().find(job=>job.path===a)
      writeFileSync(edited.plistPath,edited.raw+'\n') // 편집기가 줄바꿈 하나를 덧붙인 정도의 변경
      const warning=`  ⚠ ${edited.id}: this LaunchAgent was changed or was not written by Cronly, so it is skipped: ${edited.plistPath}. Run cronly add for its script again, or remove it with cronly remove --id ${edited.id}.`

      assert.deepEqual(readLaunchdJobs().map(job=>job.path),[b])
      let report=await captureLogs(()=>list())
      assert.ok(report.logs.some(l=>l.includes(b)&&l.includes('launchd')));assert.ok(report.logs.includes(warning))
      report=await captureLogs(()=>print())
      assert.ok(report.logs.some(l=>l.includes('<plist')));assert.ok(report.logs.includes(warning))
      await captureLogs(()=>add(c,{schedule:'@daily'}));assert.equal(readLaunchdJobs().length,2)
      await captureLogs(()=>remove(b,{}));assert.deepEqual(readLaunchdJobs().map(job=>job.path),[c])
      report=await captureLogs(()=>doctor())
      assert.equal(report.result,false);assert.ok(report.logs.includes(warning));assert.ok(report.logs.includes('  Managed entries: 1'))
      assert.ok(ctx.state()[edited.label],'the edited job itself is left loaded')
      assert.equal(ctx.cli(['list']).status,0);assert.equal(ctx.cli(['doctor']).status,1)

      // cron 스케줄러로 등록할 때: 무관한 스크립트는 launchd 확인을 통과하고, 같은 스크립트는 여전히 중복을 막는다
      process.env.CRONLY_BACKEND='cron'
      await assert.rejects(()=>add(ctx.script('d.mjs'),{schedule:'@daily'}),/crontab writes forbidden/)
      await assert.rejects(()=>add(a,{schedule:'@daily'}),/Already registered in launchd/)
    })
  })
  await testAsync('launchd: 변경된 plist는 같은 스크립트를 다시 등록하거나 id·파일로 삭제해서 복구',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();await captureLogs(()=>add(file,{schedule:'@daily'}));const job=readLaunchdJobs()[0]
      const withMetadata=(data)=>job.raw.replace(/<!-- cronly:[^ ]+ -->/,`<!-- cronly:${Buffer.from(JSON.stringify(data)).toString('base64')} -->`)

      // 다시 등록: 로드된 작업을 내리고 새 파일로 교체
      writeFileSync(job.plistPath,job.raw+'\n')
      let report=await captureLogs(()=>add(file,{schedule:'@hourly'}))
      assert.deepEqual(report.logs.slice(0,1),[`Updated: ${file} (id=${job.id})`])
      assert.deepEqual(readLaunchdJobs().map(j=>j.schedule),['@hourly']);assert.equal(ctx.state()[job.label].schedule,'@hourly')

      // 교체에 실패하면 변경된 파일도 원래대로 되돌린다
      const edited=readLaunchdJobs()[0].raw+'\n';writeFileSync(job.plistPath,edited)
      process.env.LAUNCHD_TEST_FAIL_ONCE='bootstrap'
      await assert.rejects(()=>add(file,{schedule:'@daily'}),/temporary failure/)
      assert.equal(readFileSync(job.plistPath,'utf8'),edited);assert.equal(ctx.state()[job.label].schedule,'@hourly')

      // id로 삭제
      report=await captureLogs(()=>remove(undefined,{id:job.id}))
      assert.deepEqual(report.logs,[`Removed: ${file} (id=${job.id})`])
      assert.equal(existsSync(job.plistPath),false);assert.deepEqual(ctx.state(),{})

      // 파일 경로로 삭제: 메타데이터까지 깨져 있어도 파일 이름의 id로 찾는다
      await captureLogs(()=>add(file,{schedule:'@daily'}))
      writeFileSync(job.plistPath,job.raw.replace(/<!-- cronly:[^ ]+ -->/,'<!-- invalid -->'))
      report=await captureLogs(()=>remove(file,{}))
      assert.deepEqual(report.logs,[`Removed: ${job.plistPath} (id=${job.id})`])
      assert.deepEqual(readLaunchdEntries(),[]);assert.deepEqual(ctx.state(),{})

      // 더 새로운 형식의 파일은 따로 안내한다
      await captureLogs(()=>add(file,{schedule:'@daily'}))
      const current=readLaunchdJobs()[0]
      writeFileSync(job.plistPath,withMetadata({backend:current.backend,id:current.id,path:current.path,runtime:current.runtime,runtimePath:current.runtimePath,schedule:current.schedule,pathEnv:current.pathEnv,logPath:current.logPath,format:2}))
      report=await captureLogs(()=>list())
      assert.ok(report.logs.includes(`  ⚠ ${job.id}: this LaunchAgent was written by a newer version of Cronly, so it is skipped: ${job.plistPath}. Upgrade Cronly to manage it.`))
      assert.ok(report.logs.some(l=>l.includes('No managed launchd')))

      // Finder 복제본처럼 이름이 다른 파일: id에 공백이 있어 "remove --id"를 안내하면 셸이 인자를 나눈다
      writeFileSync(job.plistPath,current.raw)
      const copy=join(ctx.agents,`${job.label} copy.plist`);writeFileSync(copy,current.raw)
      report=await captureLogs(()=>list())
      assert.ok(report.logs.includes(`  ⚠ This file is not named like a Cronly LaunchAgent, so it is skipped: ${copy}. Delete it if it is a leftover copy.`))
      assert.ok(!report.logs.some(l=>l.includes('--id')))
      const pasted=ctx.cli(['remove','--id',job.id,'copy'])
      assert.equal(pasted.status,1);assert.match(pasted.stderr,/exactly one file path, --id or --name/)
      assert.equal(readLaunchdJobs().length,1);assert.ok(ctx.state()[job.label],'the valid job is kept')
      rmSync(copy)

      // 읽을 수조차 없는 파일은 되돌릴 수 없으므로 교체·삭제하지 않는다
      chmodSync(job.plistPath,0o000)
      try{
        assert.equal(readLaunchdEntries()[0].raw,undefined)
        report=await captureLogs(()=>list())
        assert.ok(report.logs.includes(`  ⚠ This LaunchAgent cannot be read, so it is skipped: ${job.plistPath}. Check its permissions, or delete the file.`))
        await assert.rejects(()=>add(file,{schedule:'@daily'}),/Invalid Cronly LaunchAgent/)
        await assert.rejects(()=>remove(undefined,{id:job.id}),/Invalid Cronly LaunchAgent/)
        assert.equal((await captureLogs(()=>doctor())).result,false)
      }finally{chmodSync(job.plistPath,0o644)}
      assert.equal(readLaunchdJobs().length,1)
    })
  })
  await testAsync('launchd: bootstrap 실패 시 새 작업을 제거하고 기존 작업을 복원',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();process.env.LAUNCHD_TEST_FAIL='bootstrap'
      await assert.rejects(()=>add(file,{schedule:'@daily'}),/operation denied/)
      assert.deepEqual(readLaunchdJobs(),[])
      process.env.LAUNCHD_TEST_FAIL='';await captureLogs(()=>add(file,{schedule:'@daily'}));const original=readLaunchdJobs()[0]
      process.env.LAUNCHD_TEST_FAIL_ONCE='bootstrap'
      await assert.rejects(()=>add(file,{schedule:'@hourly'}),/temporary failure/)
      assert.equal(readLaunchdJobs()[0].raw,original.raw);assert.equal(ctx.state()[original.label].schedule,'@daily')
    })
  })
  await testAsync('launchd: 부분 등록·복원 실패와 로드된 고아 작업을 보고',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();process.env.LAUNCHD_TEST_FAIL_AFTER='1'
      await assert.rejects(()=>add(file,{schedule:'@daily'}),/failed after loading/)
      assert.deepEqual(ctx.state(),{});assert.deepEqual(readLaunchdJobs(),[])
      process.env.LAUNCHD_TEST_FAIL_AFTER='';await captureLogs(()=>add(file,{schedule:'@daily'}))
      process.env.LAUNCHD_TEST_FAIL='bootstrap'
      await assert.rejects(()=>add(file,{schedule:'@hourly'}),/could not restore/)
      assert.equal(readLaunchdJobs()[0].schedule,'@daily')
      process.env.LAUNCHD_TEST_FAIL='';ctx.setState({[LABEL_PREFIX+makeId(file)]:{}});rmSync(readLaunchdJobs()[0].plistPath)
      await assert.rejects(()=>add(file,{schedule:'@daily'}),/without a matching/)
      assert.ok(ctx.state()[LABEL_PREFIX+makeId(file)])
    })
  })
  await testAsync('launchd: bootout 실패 시 기존 작업·파일을 보존하고 미로드 작업도 삭제 가능',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();await captureLogs(()=>add(file,{schedule:'@daily'}));const job=readLaunchdJobs()[0]
      process.env.LAUNCHD_TEST_FAIL='bootout';await assert.rejects(()=>remove(file,{}),/operation denied/)
      assert.equal(readLaunchdJobs()[0].raw,job.raw);assert.ok(ctx.state()[job.label])
      process.env.LAUNCHD_TEST_FAIL='';ctx.setState({});await captureLogs(()=>remove(file,{}));assert.deepEqual(readLaunchdJobs(),[])
    })
  })
  await testAsync('launchd doctor: 세션·읽기 오류와 실행 실패·권한·미로드 상태를 진단',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();await captureLogs(()=>add(file,{schedule:'@daily'}));const job=readLaunchdJobs()[0]
      assert.equal((await captureLogs(()=>doctor())).result,true)
      process.env.LAUNCHD_TEST_EXIT='7';let report=await captureLogs(()=>doctor());assert.equal(report.result,false);assert.ok(report.logs.some(l=>l.includes('exit 7')))
      process.env.LAUNCHD_TEST_EXIT='';ctx.setState({});report=await captureLogs(()=>doctor());assert.equal(report.result,false);assert.ok(report.logs.some(l=>l.includes('not loaded')))
      chmodSync(file,0o000);assert.equal((await captureLogs(()=>doctor())).result,false);chmodSync(file,0o755)
      process.env.LAUNCHD_TEST_FAIL='print';assert.equal((await captureLogs(()=>doctor())).result,false)
      process.env.LAUNCHD_TEST_FAIL='';process.env.LAUNCHD_TEST_READ_FAIL='1';assert.equal((await captureLogs(()=>doctor())).result,false)
      process.env.LAUNCHD_TEST_READ_FAIL='';await withPatchedVersion('v14.7.0',async()=>assert.equal((await captureLogs(()=>doctor())).result,false))
      assert.equal(findEntryIssues({...job,runtime:'exec',runtimePath:''}).length,0)
    })
  })
  await testAsync('launchd: .sh는 #! 줄의 인터프리터로 등록하고 /bin/sh로 남은 작업은 doctor가 실패 없이 알림',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const shell=ctx.script('myshell','#!/bin/sh\nexec /bin/sh "$@"\n');const file=ctx.script('job.sh',`#!${shell}\necho ok\n`)
      await captureLogs(()=>add(file,{schedule:'@daily'}))
      let [job]=readLaunchdJobs();assert.equal(job.runtime,shell);assert.deepEqual(launchdConfig(job).ProgramArguments,[shell,file])
      let report=await captureLogs(()=>doctor());assert.equal(report.result,true);assert.ok(!report.logs.some(l=>l.includes('although the script starts with')))
      await captureLogs(()=>add(file,{schedule:'@daily',runtime:'sh'}))
      ;[job]=readLaunchdJobs();assert.deepEqual(launchdConfig(job).ProgramArguments,['/bin/sh',file])
      report=await captureLogs(()=>doctor());assert.equal(report.result,true)
      assert.ok(report.logs.includes(`  ${job.id}: runs with /bin/sh although the script starts with #!${shell}. Run cronly add again to follow that line.`))
    })
  })
  await testAsync('launchd: 동시 등록이 각 작업을 보존하고 print 오류를 등록 성공으로 취급하지 않음',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const a=ctx.script('a.mjs'),b=ctx.script('b.mjs');process.env.LAUNCHD_TEST_DELAY='100'
      const results=await Promise.all([ctx.cliAsync(['add',a,'--daily','08:00']),ctx.cliAsync(['add',b,'--daily','09:00'])])
      for(const result of results)assert.equal(result.status,0,result.stderr)
      assert.equal(readLaunchdJobs().length,2);assert.equal(Object.keys(ctx.state()).length,2)
      process.env.LAUNCHD_TEST_FAIL='print';await assert.rejects(()=>add(a,{schedule:'@daily'}),/operation denied/)
    })
  })
  await testAsync('launchd: plist 교체 실패 시 임시 파일과 잘못된 등록을 남기지 않음',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();process.env.LAUNCHD_TEST_BLOCK_TARGET='1'
      await assert.rejects(()=>add(file,{schedule:'@daily'}),/EISDIR|EEXIST|ENOTEMPTY/)
      assert.equal(readdirSync(ctx.agents).some(name=>name.endsWith('.tmp')),false)
      assert.deepEqual(ctx.state(),{})
    })
  })
  await testAsync('launchd: 교체에 실패하면 UTF-8이 아닌 기존 파일도 바이트 그대로 되돌림',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();mkdirSync(ctx.agents)
      // plutil -convert binary1로 바꾼 plist처럼, 문자열로 읽었다가 쓰면 깨지는 내용
      const binary=Buffer.from([0x62,0x70,0x6c,0x69,0x73,0x74,0x30,0x30,0xd1,0x01,0x02,0xff,0xfe,0x00,0x80])
      const plistPath=join(ctx.agents,`${LABEL_PREFIX}${makeId(file)}.plist`);writeFileSync(plistPath,binary)
      process.env.LAUNCHD_TEST_FAIL='bootstrap'
      await assert.rejects(()=>add(file,{schedule:'@daily'}),/operation denied/)
      assert.ok(readFileSync(plistPath).equals(binary),'the previous file is restored byte for byte')
      process.env.LAUNCHD_TEST_FAIL=''
      await captureLogs(()=>add(file,{schedule:'@daily'}));assert.equal(readLaunchdJobs().length,1)
    })
  })
  await testAsync('launchd: 자식 추적에 실패해도 이미 실행한 launchctl 명령의 결과를 그대로 보고',async()=>{
    await withLaunchdSandbox(async ctx=>{
      const file=ctx.script();await captureLogs(()=>add(file,{schedule:'@daily'}));const job=readLaunchdJobs()[0]
      const failing=()=>{throw Object.assign(new Error('no space left on device'),{code:'ENOSPC'})}
      // bootout은 실제로 실행된다. 실패로 보이면 복원 단계가 이 작업을 다시 올리지 않는다
      const result=await runLaunchctl(['bootout',`${getLaunchdDomain()}/${job.label}`],failing)
      assert.equal(result.ok,true);assert.deepEqual(ctx.state(),{})
      assert.equal((await runLaunchctl(['print',`${getLaunchdDomain()}/${job.label}`],failing)).ok,false)
    })
  })
  await testAsync('launchd 명령 누락: 자식 프로세스 생성 오류를 정상 실패로 반환',async()=>{
    await withLaunchdSandbox(async()=>{
      const path=process.env.PATH;process.env.PATH='/no-launchctl'
      try{const r=await runLaunchctl(['print',getLaunchdDomain()],()=>assert.fail('unspawned process tracked'));assert.equal(r.ok,false);assert.match(r.detail,/ENOENT/)}finally{process.env.PATH=path}
    })
  })
}
