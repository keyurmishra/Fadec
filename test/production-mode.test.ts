import { describe, expect, it } from 'vitest'

import { call, cookieFrom, STUDENT, TEACHER, testDb } from './harness'

/*
  With SEED_DEMO off, as in production, the Worker writes no demo data and
  accepts no demo account. This file runs in its own module graph, so its first
  request is the first this isolate serves, and the seed decision is made then.
*/
const PROD = { seedDemo: 'false' }

describe('production mode (SEED_DEMO = "false")', () => {
  it('serves an empty, migrated database without seeding it', async () => {
    expect((await call('/api/health', PROD)).status).toBe(200)
    const db = testDb()
    for (const table of ['teachers', 'students', 'courses', 'subjects', 'assignments', 'quizzes', 'course_enrolments']) {
      const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>()
      expect(row?.n, table).toBe(0)
    }
    expect(await db.prepare("SELECT value FROM meta WHERE key = 'seed_version'").first()).toBeNull()
  })

  it('refuses the demo teacher and student accounts', async () => {
    const teacher = await call('/api/teacher/signin', { body: TEACHER, ...PROD })
    expect(teacher.status).toBe(401)
    expect(teacher.headers.get('set-cookie')).toBeNull()
    expect((await call('/api/student/signin', { body: STUDENT, ...PROD })).status).toBe(401)
  })

  it('does not honour a demo teacher session made elsewhere', async () => {
    // Signed with the same key while demo data is on. The isolate has already
    // decided not to seed, so this request only issues the cookie.
    const cookie = cookieFrom((await call('/api/teacher/signin', { body: TEACHER, seedDemo: 'true' })).headers)
    expect(cookie).toContain('fadec_teacher=')
    expect((await call('/api/teacher/me', { cookie, ...PROD })).status).toBe(401)
    expect((await call('/api/teacher/courses', { cookie, ...PROD })).status).toBe(401)
  })

  it('treats a missing SEED_DEMO as off', async () => {
    expect((await call('/api/teacher/signin', { body: TEACHER, seedDemo: null })).status).toBe(401)
  })
})
