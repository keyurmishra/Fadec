/*
  bun run admin:create -- --env local|staging|production --email you@academy.example --name "Your Name" [--origin https://your.site]

  Creates the first academy admin account in one environment's database and
  prints a one-time set-up link (valid 72 hours) where that person chooses
  their password. Every later account is created from the admin screen.

  - The account is written with no password. Only the link's hash is stored.
  - Staging and production ask you to type the environment's name first, and
    need --origin so the link points at the right site.
  - It refuses an email that already has an account (the insert fails).
  - Nothing else in the database is touched.
*/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'

const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

const env = arg('env')
const email = arg('email')?.trim().toLowerCase()
const name = arg('name')?.trim()
const origin = arg('origin') ?? (env === 'local' ? 'http://localhost:5173' : undefined)

function fail(message: string): never {
  console.error(message)
  console.error('Usage: bun run admin:create -- --env local|staging|production --email you@academy.example --name "Your Name" [--origin https://your.site]')
  process.exit(2)
}

if (env !== 'local' && env !== 'staging' && env !== 'production') fail('Choose --env local, staging or production.')
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fail('Give a valid --email.')
if (!name || name.length > 80) fail('Give a --name of at most 80 characters.')
if (!origin || !/^https?:\/\/[^/\s]+$/.test(origin)) fail('Give --origin, the site address the link should open, e.g. https://fadec.example (no path).')

if (env !== 'local') {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  console.log(`This creates an admin account for ${email} in the ${env.toUpperCase()} database.`)
  const answer = (await rl.question(`Type "${env}" to continue: `)).trim()
  rl.close()
  if (answer !== env) {
    console.log('Nothing was written.')
    process.exit(1)
  }
}

const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
const token = encode(crypto.getRandomValues(new Uint8Array(32)))
const tokenHash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex')
const userId = `usr-${encode(crypto.getRandomValues(new Uint8Array(12)))}`
const linkId = `pwl-${encode(crypto.getRandomValues(new Uint8Array(12)))}`
const now = new Date()
const expires = new Date(now.getTime() + 72 * 60 * 60 * 1000)
const q = (value: string) => `'${value.replace(/'/g, "''")}'`

const sql = [
  `INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES (${q(userId)}, ${q(email)}, ${q(name)}, 'ACTIVE', ${q(now.toISOString())}, ${q(now.toISOString())});`,
  `INSERT INTO user_roles (user_id, role, granted_at) VALUES (${q(userId)}, 'ACADEMY_ADMIN', ${q(now.toISOString())});`,
  `INSERT INTO password_links (id, token_hash, user_id, purpose, created_at, expires_at) VALUES (${q(linkId)}, ${q(tokenHash)}, ${q(userId)}, 'SET_UP', ${q(now.toISOString())}, ${q(expires.toISOString())});`,
].join('\n')

const dir = mkdtempSync(join(tmpdir(), 'fadec-admin-'))
const file = join(dir, 'admin.sql')
writeFileSync(file, sql)
const target = env === 'local' ? ['--local'] : ['--remote', '--env', env]
const run = Bun.spawnSync(['bunx', 'wrangler', 'd1', 'execute', 'DB', ...target, '--file', file], {
  cwd: join(import.meta.dir, '..'),
  stdio: ['inherit', 'inherit', 'inherit'],
  env: { ...process.env, CI: 'true' },
})
rmSync(dir, { recursive: true, force: true })
if (run.exitCode !== 0) {
  console.error('Creating the account failed: see the Wrangler output above. If the email already has an account, use the admin screen instead.')
  process.exit(run.exitCode ?? 1)
}

console.log(`\nAdmin account created for ${email}.`)
console.log('Open this link to choose a password. It works once, for 72 hours:\n')
console.log(`  ${origin}/account/password#token=${token}\n`)
