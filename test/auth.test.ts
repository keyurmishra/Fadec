import { afterEach, describe, expect, it, vi } from 'vitest'

import { hashPassword, needsRehash, passwordProblem, verifyPassword } from '../src/worker/auth/passwords'
import { ADMIN, call, cookieFrom, DEMO_PASSWORD, signIn, STUDENT, TEACHER, testDb } from './harness'

/*
  M2: real sign-in. Email and password, server-side sessions that can be
  revoked, rate limits, and the account's own sessions and password.
*/
afterEach(() => vi.useRealTimers())

const signin = (body: Record<string, unknown>, ip?: string) => call('/api/auth/signin', { body, ip })

describe('passwords', () => {
  it('hashes with a random salt and verifies only the right password', async () => {
    const a = await hashPassword('correct horse battery')
    const b = await hashPassword('correct horse battery')
    expect(a).toMatch(/^pbkdf2-sha256\$100000\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/)
    expect(a).not.toBe(b)
    expect(await verifyPassword('correct horse battery', a)).toBe(true)
    expect(await verifyPassword('correct horse batterY', a)).toBe(false)
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false)
  })

  it('flags weaker stored settings for an upgrade at the next sign-in', async () => {
    expect(needsRehash(await hashPassword('correct horse battery'))).toBe(false)
    expect(needsRehash(await hashPassword('correct horse battery', 1000))).toBe(true)
  })

  it('asks only for length, and not the email itself', () => {
    expect(passwordProblem('short')).toMatch(/at least 12/)
    expect(passwordProblem('x'.repeat(257))).toMatch(/at most 256/)
    expect(passwordProblem('ada@example.com', 'ada@example.com')).toMatch(/email/)
    expect(passwordProblem('a long enough passphrase')).toBeNull()
  })
})

describe('sign-in', () => {
  it('validates the shape before looking anyone up', async () => {
    const res = await signin({ email: 'x', password: '' })
    expect(res.status).toBe(422)
    expect(Object.keys(res.json.fieldErrors).sort()).toEqual(['email', 'password'])
  })

  it('signs in with email and password, case-insensitive on the email, and sets an HttpOnly session cookie', async () => {
    const res = await signin({ email: TEACHER.email.toUpperCase(), password: DEMO_PASSWORD })
    expect(res.status).toBe(200)
    const header = res.headers.get('set-cookie') ?? ''
    expect(header).toMatch(/^fadec_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200$/)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.json).toEqual(
      expect.objectContaining({
        user: expect.objectContaining({ email: TEACHER.email, roles: ['TEACHER'], status: 'ACTIVE' }),
        availableWorkspaces: ['TEACHER'],
        activeWorkspace: 'TEACHER',
        teacherProfileId: TEACHER.teacherId,
        studentProfileId: null,
      }),
    )
    expect(JSON.stringify(res.json)).not.toMatch(/pbkdf2|password_hash/)

    const session = await call('/api/auth/session', { cookie: cookieFrom(res.headers) })
    expect(session.status).toBe(200)
    expect(session.json.user.email).toBe(TEACHER.email)
  })

  it('stores only a hash of the session token', async () => {
    const cookie = await signIn(STUDENT)
    const token = cookie.split('=')[1]
    const rows = await testDb().prepare('SELECT token_hash FROM sessions').all<{ token_hash: string }>()
    expect(rows.results.some((r) => r.token_hash === token)).toBe(false)
    expect(rows.results.every((r) => /^[0-9a-f]{64}$/.test(r.token_hash))).toBe(true)
  })

  it('gives one answer for an unknown email and a wrong password', async () => {
    const unknown = await signin({ email: 'nobody@fadec.example', password: DEMO_PASSWORD })
    const wrong = await signin({ email: STUDENT.email, password: 'not the password' })
    expect(unknown.status).toBe(401)
    expect(wrong.status).toBe(401)
    expect(unknown.json).toEqual(wrong.json)
    expect(wrong.headers.get('set-cookie')).toBeNull()
  })

  it('locks an email after 5 failures for 15 minutes, then lets the right password in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T09:00:00.000Z'))
    const email = 'theo.bennett@fadec.example'
    for (let i = 0; i < 5; i += 1) expect((await signin({ email, password: `wrong-${i}` })).status).toBe(401)

    // Locked: even the right password is refused, and the answer says when to retry.
    const locked = await signin({ email, password: DEMO_PASSWORD })
    expect(locked.status).toBe(429)
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(800)

    vi.setSystemTime(new Date('2026-12-01T09:16:00.000Z'))
    expect((await signin({ email, password: DEMO_PASSWORD })).status).toBe(200)
    // A success clears the count: one more mistake is not a lockout.
    expect((await signin({ email, password: 'wrong-again' })).status).toBe(401)
    expect((await signin({ email, password: DEMO_PASSWORD })).status).toBe(200)
  })

  it('limits failures from one IP across many emails', async () => {
    const ip = '192.0.2.10'
    for (let i = 0; i < 20; i += 1) expect((await signin({ email: `guess${i}@fadec.example`, password: 'guess' }, ip)).status).toBe(401)
    expect((await signin({ email: 'maya.okafor@fadec.example', password: DEMO_PASSWORD }, ip)).status).toBe(429)
    expect((await signin({ email: 'maya.okafor@fadec.example', password: DEMO_PASSWORD }, '192.0.2.11')).status).toBe(200)
  })

  it('tells a suspended account so only after the right password', async () => {
    const db = testDb()
    await db.prepare(`UPDATE users SET status = 'SUSPENDED' WHERE email = 'lucas.ferreira@fadec.example'`).run()
    const wrong = await signin({ email: 'lucas.ferreira@fadec.example', password: 'not the password' })
    expect(wrong.status).toBe(401)
    const right = await signin({ email: 'lucas.ferreira@fadec.example', password: DEMO_PASSWORD })
    expect(right.status).toBe(403)
    expect(right.json.error).toMatch(/suspended/)
    expect(right.headers.get('set-cookie')).toBeNull()
  })

  it('refuses an account that has no password yet, or no role that opens anything', async () => {
    const db = testDb()
    const at = new Date().toISOString()
    await db.batch([
      db.prepare(`INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES ('usr-nopass', 'nopass@fadec.example', 'No Pass', 'ACTIVE', ?1, ?1)`).bind(at),
      db.prepare(`INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at) SELECT 'usr-norole', 'norole@fadec.example', 'No Role', password_hash, 'ACTIVE', ?1, ?1 FROM users WHERE id = 'usr-admin'`).bind(at),
      // A TEACHER role with no teaching profile opens nothing either.
      db.prepare(`INSERT INTO user_roles (user_id, role, granted_at) VALUES ('usr-norole', 'TEACHER', ?1)`).bind(at),
    ])
    expect((await signin({ email: 'nopass@fadec.example', password: DEMO_PASSWORD })).status).toBe(401)
    const noRole = await signin({ email: 'norole@fadec.example', password: DEMO_PASSWORD })
    expect(noRole.status).toBe(403)
    expect(noRole.json.error).toMatch(/no access/)
  })

  it('upgrades a weaker stored hash at sign-in', async () => {
    const db = testDb()
    await db.prepare(`UPDATE users SET password_hash = ?1 WHERE email = 'hana.sato@fadec.example'`).bind(await hashPassword(DEMO_PASSWORD, 1000)).run()
    expect((await signin({ email: 'hana.sato@fadec.example', password: DEMO_PASSWORD })).status).toBe(200)
    const row = await db.prepare(`SELECT password_hash FROM users WHERE email = 'hana.sato@fadec.example'`).first<{ password_hash: string }>()
    expect(row?.password_hash).toMatch(/^pbkdf2-sha256\$100000\$/)
  })
})

describe('sessions', () => {
  it('ends on sign-out, and the old cookie stops working', async () => {
    const cookie = await signIn(STUDENT)
    expect((await call('/api/student/me', { cookie })).status).toBe(200)
    const out = await call('/api/auth/signout', { cookie, method: 'POST' })
    expect(out.status).toBe(200)
    expect(out.headers.get('set-cookie')).toMatch(/fadec_session=; .*Max-Age=0/)
    expect((await call('/api/student/me', { cookie })).status).toBe(401)
    expect((await call('/api/auth/session', { cookie })).status).toBe(401)
  })

  it('expires 12 hours after sign-in, and after 2 hours without a request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-02T08:00:00.000Z'))
    const cookie = await signIn({ email: 'daniel.kim@fadec.example' })

    // Active every 90 minutes: still alive at 10.5 hours.
    for (let hour = 1.5; hour <= 10.5; hour += 1.5) {
      vi.setSystemTime(new Date(Date.parse('2026-12-02T08:00:00.000Z') + hour * 3600_000))
      expect((await call('/api/auth/session', { cookie })).status, `${hour}h`).toBe(200)
    }
    // …but never past 12 hours.
    vi.setSystemTime(new Date('2026-12-02T20:00:01.000Z'))
    expect((await call('/api/auth/session', { cookie })).status).toBe(401)

    vi.setSystemTime(new Date('2026-12-03T08:00:00.000Z'))
    const idle = await signIn({ email: 'daniel.kim@fadec.example' })
    vi.setSystemTime(new Date('2026-12-03T10:00:01.000Z'))
    expect((await call('/api/auth/session', { cookie: idle })).status).toBe(401)
  })

  it('lists my sessions, ends one of mine, and cannot touch anyone else’s', async () => {
    const first = await signIn({ email: 'amelia.wright@fadec.example' })
    const second = await signIn({ email: 'amelia.wright@fadec.example' })
    const list = await call('/api/auth/sessions', { cookie: first })
    expect(list.status).toBe(200)
    expect(list.json.items).toHaveLength(2)
    expect(list.json.items.filter((s: { isCurrent: boolean }) => s.isCurrent)).toHaveLength(1)
    const other = list.json.items.find((s: { isCurrent: boolean }) => !s.isCurrent)

    // Another person cannot end it: not found, and it still works.
    const stranger = await signIn({ email: 'sam.whitfield@fadec.example' })
    expect((await call(`/api/auth/sessions/${other.id}`, { cookie: stranger, method: 'DELETE' })).status).toBe(404)
    expect((await call('/api/auth/session', { cookie: second })).status).toBe(200)

    expect((await call(`/api/auth/sessions/${other.id}`, { cookie: first, method: 'DELETE' })).status).toBe(200)
    expect((await call('/api/auth/session', { cookie: second })).status).toBe(401)
    expect((await call('/api/auth/session', { cookie: first })).status).toBe(200)
  })

  it('signs out everywhere else', async () => {
    const keep = await signIn({ email: 'jonas.weber@fadec.example' })
    const a = await signIn({ email: 'jonas.weber@fadec.example' })
    const b = await signIn({ email: 'jonas.weber@fadec.example' })
    const res = await call('/api/auth/sessions/revoke-others', { cookie: keep, method: 'POST' })
    expect(res.json).toEqual({ ended: 2 })
    for (const cookie of [a, b]) expect((await call('/api/auth/session', { cookie })).status).toBe(401)
    expect((await call('/api/auth/session', { cookie: keep })).status).toBe(200)
  })

  it('switches only to a workspace the account holds', async () => {
    const db = testDb()
    const at = new Date().toISOString()
    // Aisha is a student; make her a teacher too, with a profile.
    await db.batch([
      db.prepare(`INSERT INTO user_roles (user_id, role, granted_at) VALUES ('usr-u-011', 'TEACHER', ?1)`).bind(at),
      db.prepare(`INSERT INTO teachers (id, name, email, department, headline, user_id) VALUES ('tch-aisha', 'Aisha Bello', 'aisha.bello@fadec.example', 'Ground school', 'Assistant', 'usr-u-011')`),
    ])
    const cookie = await signIn({ email: 'aisha.bello@fadec.example' }, 'STUDENT')
    const session = await call('/api/auth/session', { cookie })
    expect(session.json.availableWorkspaces).toEqual(['TEACHER', 'STUDENT'])
    expect(session.json.activeWorkspace).toBe('STUDENT')

    const toTeacher = await call('/api/auth/workspace', { cookie, body: { workspace: 'TEACHER' } })
    expect(toTeacher.status).toBe(200)
    expect(toTeacher.json.activeWorkspace).toBe('TEACHER')
    expect((await call('/api/auth/workspace', { cookie, body: { workspace: 'ACADEMY_ADMIN' } })).status).toBe(422)
    // Both portals answer, because the account holds both roles.
    expect((await call('/api/teacher/me', { cookie })).status).toBe(200)
    expect((await call('/api/student/me', { cookie })).status).toBe(200)
    // And admin routes still do not.
    expect((await call('/api/admin/accounts', { cookie })).status).toBe(404)
  })

  it('ignores a cookie that is not a session token', async () => {
    for (const cookie of ['fadec_session=', 'fadec_session=abc', `fadec_session=${'A'.repeat(43)}`, "fadec_session=' OR 1=1 --"]) {
      expect((await call('/api/auth/session', { cookie })).status, cookie).toBe(401)
    }
  })
})

describe('changing my password', () => {
  it('needs the current password, ends my other sessions, and the new password works', async () => {
    const email = 'ravi.menon@fadec.example'
    const here = await signIn({ email })
    const elsewhere = await signIn({ email })

    expect((await call('/api/auth/password', { cookie: here, body: { currentPassword: 'wrong password!', newPassword: 'a brand new passphrase' } })).json.fieldErrors).toHaveProperty('currentPassword')
    expect((await call('/api/auth/password', { cookie: here, body: { currentPassword: DEMO_PASSWORD, newPassword: 'short' } })).json.fieldErrors).toHaveProperty('newPassword')

    const ok = await call('/api/auth/password', { cookie: here, body: { currentPassword: DEMO_PASSWORD, newPassword: 'a brand new passphrase' } })
    expect(ok.status).toBe(200)
    expect((await call('/api/auth/session', { cookie: elsewhere })).status).toBe(401)
    expect((await call('/api/auth/session', { cookie: here })).status).toBe(200)

    expect((await signin({ email, password: DEMO_PASSWORD })).status).toBe(401)
    expect((await signin({ email, password: 'a brand new passphrase' })).status).toBe(200)
  })
})

describe('cross-site requests', () => {
  it('refuses a write from another site, and accepts one from FADEC itself', async () => {
    const body = { email: ADMIN.email, password: DEMO_PASSWORD }
    expect((await call('/api/auth/signin', { body, headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect((await call('/api/auth/signin', { body, headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await call('/api/auth/signin', { body, headers: { origin: 'null' } })).status).toBe(403)
    expect((await call('/api/auth/signin', { body, headers: { origin: 'http://localhost', 'sec-fetch-site': 'same-origin' } })).status).toBe(200)
    // Reads are not affected.
    expect((await call('/api/health', { headers: { origin: 'https://evil.example' } })).status).toBe(200)
  })
})
