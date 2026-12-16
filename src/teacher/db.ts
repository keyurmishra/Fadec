/*
  Database readiness for the teaching studio and student portal.

  The schema lives in versioned migration files under migrations/, applied with
  `wrangler d1 migrations apply` (see the db:migrate:* scripts). The Worker
  never creates or changes tables while it serves requests. It only checks, once
  per isolate, that the database has had the migration this code was written
  against, and refuses to serve (503) when it has not.

  Demo data is written only where the environment asks for it (SEED_DEMO =
  "true": local and staging). The seed itself is unchanged: it runs once behind
  the seed_version marker, with fixed ids and INSERT OR IGNORE, so two isolates
  racing on their first request cannot duplicate rows, and a row a teacher later
  deletes is not resurrected by the next restart.
*/
import { seedDatabase } from './seeds'

/** The D1 binding every teaching handler reads through. */
export type { Db } from './sql'

/**
 * The newest migration this code needs. Bump it in the same change that adds a
 * file to migrations/: a test fails if the two disagree.
 */
export const REQUIRED_MIGRATION = '0005_lecture_progress.sql'

/** The database is reachable but has not had REQUIRED_MIGRATION applied. */
export class DatabaseNotMigrated extends Error {
  constructor(detail: string) {
    super(`Database is not migrated (needs ${REQUIRED_MIGRATION}): ${detail}. Run \`bun run db:migrate:local\` locally, or \`bun run db:migrate:staging\` / \`db:migrate:production\` for a deployed environment.`)
    this.name = 'DatabaseNotMigrated'
  }
}

/** Throws DatabaseNotMigrated unless d1_migrations records REQUIRED_MIGRATION. */
export async function checkMigrated(db: D1Database): Promise<void> {
  let row: { name: string } | null
  try {
    row = await db.prepare('SELECT name FROM d1_migrations WHERE name = ?').bind(REQUIRED_MIGRATION).first<{ name: string }>()
  } catch (error) {
    if (String(error).includes('no such table')) throw new DatabaseNotMigrated('no migrations have been applied')
    throw error
  }
  if (!row) throw new DatabaseNotMigrated(`${REQUIRED_MIGRATION} has not been applied`)
}

/** Only the exact string "true" turns demo data on: anything else, or nothing, leaves it off. */
export const demoEnabled = (env: { SEED_DEMO?: string }) => env.SEED_DEMO === 'true'

let ready: Promise<void> | null = null

/**
 * Check the schema, then seed demo data where allowed, once per isolate. A
 * failed attempt clears the promise so the next request retries instead of
 * caching the error.
 */
export function ensureDatabase(db: D1Database, options: { seedDemo: boolean }): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await checkMigrated(db)
      if (options.seedDemo) await seedDatabase(db)
    })().catch((error: unknown) => {
      ready = null
      throw error
    })
  }
  return ready
}
