// A disposable registry and global prefix for CLI tests. Never run a real install.
const { appendFileSync, readFileSync, writeFileSync } = require('fs')
const { join } = require('path')
const args = process.argv.slice(2)
const fixture = JSON.parse(readFileSync(process.env.CRONLY_TEST_NPM_PLAN, 'utf8'))
appendFileSync(fixture.log, JSON.stringify(args) + '\n')
if (args[0] === fixture.fail) {
  if (fixture.error) console.error(fixture.error)
  process.exit(1)
}
switch (args[0]) {
  case 'view':
    console.log(JSON.stringify(fixture.latest))
    break
  case 'prefix':
    console.log(fixture.prefix)
    break
  case 'root':
    if (process.env.npm_config_prefix !== fixture.prefix) process.exit(2)
    console.log(fixture.root)
    break
  case 'install':
    if (process.env.npm_config_prefix !== fixture.prefix) process.exit(2)
    if (!fixture.dryRun) {
      const spec = args.find(arg => arg.startsWith('@fureweb/cronly@'))
      const file = join(fixture.root, '@fureweb', 'cronly', 'package.json')
      const manifest = JSON.parse(readFileSync(file, 'utf8'))
      manifest.version = spec.slice('@fureweb/cronly@'.length)
      writeFileSync(file, JSON.stringify(manifest))
    }
    break
  default:
    process.exit(2)
}
