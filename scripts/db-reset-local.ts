/*
  bun run db:reset:local

  Deletes the LOCAL development database (only the D1 state under
  .wrangler/state/v3/d1 in this checkout) and rebuilds it from migrations/.
  Demo data is written again on the first API request, because local
  development has SEED_DEMO = "true".

  It never touches staging or production: it runs only `--local` Wrangler
  commands, and refuses to run when CLOUDFLARE_ENV is set. Stop `bun run dev`
  first, or the running server keeps the old database open.

  Asks before deleting. Pass --yes to skip the question (CI does).
*/
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'

const root = join(import.meta.dir, '..')
const d1State = join(root, '.wrangler', 'state', 'v3', 'd1')

if (process.env.CLOUDFLARE_ENV) {
  console.error(`CLOUDFLARE_ENV is set to "${process.env.CLOUDFLARE_ENV}". This script only resets the local database: unset it and run again.`)
  process.exit(2)
}

if (existsSync(d1State)) {
  const files = readdirSync(d1State, { recursive: true }).filter((f) => String(f).endsWith('.sqlite'))
  console.log(`This deletes the local development database (${files.length} file${files.length === 1 ? '' : 's'}):`)
  console.log(`  ${d1State}`)
  console.log('Everything in it is lost, including anything you created while testing locally.')
  if (!process.argv.includes('--yes')) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    const answer = (await rl.question('Type "reset" to continue: ')).trim()
    rl.close()
    if (answer !== 'reset') {
      console.log('Nothing was deleted.')
      process.exit(1)
    }
  }
  rmSync(d1State, { recursive: true, force: true })
  console.log('Local database deleted.')
} else {
  console.log('No local database yet.')
}

const apply = Bun.spawnSync(['bunx', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local'], { cwd: root, stdio: ['inherit', 'inherit', 'inherit'], env: { ...process.env, CI: process.env.CI ?? 'true' } })
if (apply.exitCode !== 0) {
  console.error('Applying the migrations failed: see the Wrangler output above.')
  process.exit(apply.exitCode ?? 1)
}
console.log('Local database rebuilt from migrations/. Run `bun run dev`: demo data is written on the first request.')
