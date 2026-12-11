import { describe, expect, it } from 'vitest'

import { ADMIN, call, DEMO_PASSWORD, STUDENT, TEACHER, testDb } from './harness'

/*
  With SEED_DEMO off, as in production, the Worker writes no demo data and
  creates no demo account. This file runs in its own module graph, so its first
  request is the first this isolate serves, and the seed decision is made then.
*/
const PROD = { seedDemo: 'false' }

describe('production mode (SEED_DEMO = "false")', () => {
  it('serves an empty, migrated database without seeding it', async () => {
    expect((await call('/api/health', PROD)).status).toBe(200)
    const db = testDb()
    for (const table of ['users', 'teachers', 'students', 'courses', 'subjects', 'assignments', 'quizzes', 'course_enrolments']) {
      const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>()
      expect(row?.n, table).toBe(0)
    }
    expect(await db.prepare("SELECT value FROM meta WHERE key = 'seed_version'").first()).toBeNull()
  })

  it('has no demo accounts: the demo teacher, student and admin cannot sign in', async () => {
    for (const who of [TEACHER, STUDENT, ADMIN]) {
      const res = await call('/api/auth/signin', { body: { email: who.email, password: DEMO_PASSWORD }, ...PROD })
      expect(res.status, who.email).toBe(401)
      expect(res.headers.get('set-cookie')).toBeNull()
    }
    const users = await testDb().prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>()
    expect(users?.n).toBe(0)
  })

  it('treats a missing SEED_DEMO as off', async () => {
    expect((await call('/api/auth/signin', { body: { email: TEACHER.email, password: DEMO_PASSWORD }, seedDemo: null })).status).toBe(401)
  })
})
