/*
  Builds a test database from the real migration files, the same files
  `wrangler d1 migrations apply` runs, and records each one in d1_migrations the
  way Wrangler does. Tests therefore exercise the migrations themselves, never a
  second copy of the schema. (CI also applies them with Wrangler itself.)
*/

// Every file in migrations/, read as text at load time: { '../migrations/0001_baseline.sql': '…' }.
const FILES = import.meta.glob<string>('../migrations/*.sql', { query: '?raw', import: 'default', eager: true })
const byName = new Map(Object.entries(FILES).map(([path, sql]) => [path.split('/').pop()!, sql]))

/** The migration files in the order Wrangler applies them. */
export const migrationFiles = () => [...byName.keys()].filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()

/** Statements of one file. Migration files keep semicolons out of comments, so a split is exact. */
export function statementsOf(file: string): string[] {
  const sql = byName.get(file)
  if (sql === undefined) throw new Error(`No migration named ${file}`)
  return sql
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').trim() !== '')
}

/** Apply every migration not yet recorded, `upTo` (a file name) included, like `wrangler d1 migrations apply`. */
export async function applyMigrations(db: D1Database, upTo?: string): Promise<void> {
  await db
    .prepare('CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)')
    .run()
  for (const file of migrationFiles()) {
    if (upTo && file > upTo) break
    const done = await db.prepare('SELECT 1 FROM d1_migrations WHERE name = ?').bind(file).first()
    if (done) continue
    await db.batch([...statementsOf(file).map((sql) => db.prepare(sql)), db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(file)])
  }
}
