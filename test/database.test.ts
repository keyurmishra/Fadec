import { afterEach, describe, expect, it, vi } from 'vitest'

import { checkMigrated, DatabaseNotMigrated, REQUIRED_MIGRATION } from '../src/teacher/db'
import { call, testDb } from './harness'
import { applyMigrations, migrationFiles, statementsOf } from './migrations'

/*
  M1: the schema comes only from migrations/, and the Worker refuses to serve a
  database that has not had them. This file's database starts empty: the checks
  on it run before anything migrates it.
*/
afterEach(() => vi.restoreAllMocks())

const CONFIG = import.meta.glob<string>('../wrangler.jsonc', { query: '?raw', import: 'default', eager: true })['../wrangler.jsonc']

/** wrangler.jsonc without its comments (none of its strings contain `//` or `/*`). */
const wranglerConfig = () => JSON.parse(CONFIG.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'))

/** A D1 binding that answers the migration check as if `d1_migrations` were empty or missing. */
function unmigrated(real: D1Database, mode: 'empty' | 'missing'): D1Database {
  return new Proxy(real, {
    get(target, prop) {
      if (prop !== 'prepare') return Reflect.get(target, prop)
      return (sql: string) => {
        if (!sql.includes('d1_migrations')) return target.prepare(sql)
        const answer = { first: async () => (mode === 'empty' ? null : Promise.reject(new Error('D1_ERROR: no such table: d1_migrations'))) }
        return { bind: () => answer, ...answer }
      }
    },
  })
}

describe('database migrations', () => {
  it('names the newest migration file as the one the code requires', () => {
    const files = migrationFiles()
    expect(files.length).toBeGreaterThan(0)
    expect(files.at(-1)).toBe(REQUIRED_MIGRATION)
    // Numbered without gaps or repeats: 0001, 0002, …
    expect(files.map((f) => f.slice(0, 4))).toEqual(files.map((_, i) => String(i + 1).padStart(4, '0')))
  })

  it('treats an empty database as not migrated, then accepts it once the migrations are applied', async () => {
    const db = testDb()
    await expect(checkMigrated(db)).rejects.toBeInstanceOf(DatabaseNotMigrated)
    await applyMigrations(db)
    await expect(checkMigrated(db)).resolves.toBeUndefined()

    // The Worker no longer builds tables: every table it uses comes from the files.
    const tables = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all<{ name: string }>()
    expect(tables.results.map((t) => t.name)).toEqual(
      expect.arrayContaining(['meta', 'teachers', 'students', 'courses', 'course_enrolments', 'lessons', 'assignments', 'assignment_submissions', 'quizzes', 'quiz_attempts', 'subjects', 'd1_migrations']),
    )
  })

  it('applies the migrations a second time as a no-op', async () => {
    const db = testDb()
    const before = await db.prepare('SELECT COUNT(*) AS n FROM d1_migrations').first<{ n: number }>()
    await applyMigrations(db)
    // Running the statements themselves again is also harmless: every CREATE is IF NOT EXISTS.
    for (const file of migrationFiles()) await db.batch(statementsOf(file).map((sql) => db.prepare(sql)))
    const after = await db.prepare('SELECT COUNT(*) AS n FROM d1_migrations').first<{ n: number }>()
    expect(after?.n).toBe(before?.n)
  })

  it.each(['empty', 'missing'] as const)('answers 503 with the standard error when d1_migrations is %s, and logs the reason', async (mode) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call('/api/health', { db: unmigrated(testDb(), mode) })
    expect(res.status).toBe(503)
    expect(res.json).toEqual({ error: expect.any(String) })
    expect(JSON.stringify(res.json)).not.toMatch(/migrat/i)
    expect(String(log.mock.calls[0]?.[0])).toContain(`needs ${REQUIRED_MIGRATION}`)
  })

  it('serves once the database is migrated', async () => {
    expect((await call('/api/health')).status).toBe(200)
    expect((await call('/api/teacher/signin', { body: { email: 'naveen.rao@fadec.example', teacherId: 'TCH-2011-004' } })).status).toBe(200)
  })
})

describe('environments', () => {
  it('gives local, staging and production separate databases from the same migrations', () => {
    const config = wranglerConfig()
    const envs = { local: config, staging: config.env.staging, production: config.env.production }
    const dbs = Object.values(envs).map((e) => e.d1_databases)
    for (const list of dbs) {
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({ binding: 'DB', migrations_dir: 'migrations' })
    }
    expect(dbs.map((l) => l[0].database_name)).toEqual(['fadec-local', 'fadec-staging', 'fadec-production'])
    expect(new Set(dbs.map((l) => l[0].database_id)).size).toBe(3)
  })

  it('turns demo data on for local and staging and off for production', () => {
    const config = wranglerConfig()
    expect(config.vars.SEED_DEMO).toBe('true')
    expect(config.env.staging.vars.SEED_DEMO).toBe('true')
    expect(config.env.production.vars.SEED_DEMO).toBe('false')
  })
})
