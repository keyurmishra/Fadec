/*
  Demo accounts, written only where SEED_DEMO is "true" (local and staging),
  after the demo teachers and students exist.

  Every seeded teacher and student gets a real account linked to their record,
  plus one demo admin. They all share DEMO_PASSWORD, stored as an ordinary
  PBKDF2 hash. The hash is computed once here rather than at seed time, so
  seeding costs no hashing work. Production never runs this file.

  Same rules as the other seeds: fixed ids, INSERT OR IGNORE, behind a marker.
*/
import { SEED_TEACHERS, SEED_TIME } from './seeds'

const SEED_VERSION = '1'

/** The shared password of every demo account. Documented in the README; never valid in production. */
export const DEMO_PASSWORD = 'fadec-demo-2026'
const DEMO_PASSWORD_HASH = 'pbkdf2-sha256$100000$0Mo-6MhtfVi4TakyPH3ZIA$w3Kmq_TLr5pMB1loMjoIQUFGhIcd4yVMIAAYCoX9vzQ'

export const DEMO_ADMIN = { id: 'usr-admin', email: 'admin@fadec.example', name: 'Academy office (demo)' }

export async function seedAccounts(db: D1Database): Promise<void> {
  const marker = await db.prepare("SELECT value FROM meta WHERE key = 'account_seed_version'").first<{ value: string }>()
  if (marker?.value === SEED_VERSION) return

  const teacherIds = SEED_TEACHERS.map((t) => t.teacherId)
  const inTeachers = teacherIds.map(() => '?').join(', ')

  await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO users (id, email, name, password_hash, status, password_changed_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'ACTIVE', ?5, ?5, ?5)`)
      .bind(DEMO_ADMIN.id, DEMO_ADMIN.email, DEMO_ADMIN.name, DEMO_PASSWORD_HASH, SEED_TIME),
    db.prepare(`INSERT OR IGNORE INTO user_roles (user_id, role, granted_at) VALUES (?1, 'ACADEMY_ADMIN', ?2)`).bind(DEMO_ADMIN.id, SEED_TIME),

    // Teachers: one account each, id derived from the teacher id.
    db
      .prepare(
        `INSERT OR IGNORE INTO users (id, email, name, password_hash, status, password_changed_at, created_at, updated_at)
         SELECT 'usr-' || lower(id), lower(email), name, ?1, 'ACTIVE', ?2, ?2, ?2 FROM teachers WHERE id IN (${inTeachers})`,
      )
      .bind(DEMO_PASSWORD_HASH, SEED_TIME, ...teacherIds),
    db
      .prepare(`INSERT OR IGNORE INTO user_roles (user_id, role, granted_at) SELECT 'usr-' || lower(id), 'TEACHER', ?1 FROM teachers WHERE id IN (${inTeachers})`)
      .bind(SEED_TIME, ...teacherIds),
    db.prepare(`UPDATE teachers SET user_id = 'usr-' || lower(id) WHERE id IN (${inTeachers}) AND user_id IS NULL`).bind(...teacherIds),

    // Students: every seeded student record (ids u-001 … u-030).
    db
      .prepare(
        `INSERT OR IGNORE INTO users (id, email, name, password_hash, status, password_changed_at, created_at, updated_at)
         SELECT 'usr-' || id, lower(email), name, ?1, 'ACTIVE', ?2, ?2, ?2 FROM students WHERE id GLOB 'u-[0-9][0-9][0-9]'`,
      )
      .bind(DEMO_PASSWORD_HASH, SEED_TIME),
    db.prepare(`INSERT OR IGNORE INTO user_roles (user_id, role, granted_at) SELECT 'usr-' || id, 'STUDENT', ?1 FROM students WHERE id GLOB 'u-[0-9][0-9][0-9]'`).bind(SEED_TIME),
    db.prepare(`UPDATE students SET user_id = 'usr-' || id WHERE id GLOB 'u-[0-9][0-9][0-9]' AND user_id IS NULL`),

    db.prepare(`INSERT INTO meta (key, value) VALUES ('account_seed_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(SEED_VERSION),
  ])
}
