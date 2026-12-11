import { describe, expect, it } from 'vitest'

import { adminCookie, call, DEMO_PASSWORD, signIn, studentCookie, teacherCookie, testDb } from './harness'

/*
  M2: admin-controlled accounts. An admin creates the account, hands over a
  one-time link, and the person sets their own password there. Every change is
  in the audit log.
*/
const tokenOf = (url: string) => url.split('#token=')[1]

describe('admin access', () => {
  it('answers 401 without a session and 404 to anyone who is not an admin', async () => {
    expect((await call('/api/admin/accounts')).status).toBe(401)
    for (const cookie of [await teacherCookie(), await studentCookie()]) {
      const res = await call('/api/admin/accounts', { cookie })
      expect(res.status).toBe(404)
      expect(res.json).toEqual({ error: 'Not found' })
      expect((await call('/api/admin/accounts', { cookie, body: { email: 'x@fadec.example', name: 'X', roles: ['ACADEMY_ADMIN'] } })).status).toBe(404)
    }
  })

  it('lists accounts with their roles and linked records, never a password hash', async () => {
    const res = await call('/api/admin/accounts', { cookie: await adminCookie() })
    expect(res.status).toBe(200)
    const priya = res.json.items.find((a: { email: string }) => a.email === 'priya.nair@fadec.example')
    expect(priya).toEqual(expect.objectContaining({ roles: ['STUDENT'], studentProfileId: 'u-001', studentNo: 'PPL-26-00001', hasPassword: true, status: 'ACTIVE' }))
    expect(JSON.stringify(res.json)).not.toMatch(/pbkdf2|password_hash/)
  })
})

describe('creating an account and setting the password', () => {
  it('creates a teacher, whose set-up link works once and signs them into the studio', async () => {
    const admin = await adminCookie()
    const created = await call('/api/admin/accounts', {
      cookie: admin,
      body: { email: ' New.Teacher@Fadec.example ', name: 'Capt. New Teacher', roles: ['TEACHER'], teacher: { department: 'Ground school', headline: 'Meteorology instructor' } },
    })
    expect(created.status).toBe(201)
    expect(created.json.account).toEqual(expect.objectContaining({ email: 'new.teacher@fadec.example', roles: ['TEACHER'], hasPassword: false }))
    expect(created.json.account.teacherProfileId).toBeTruthy()
    const { link } = created.json
    expect(link).toEqual({ url: expect.stringMatching(/^http:\/\/localhost\/account\/password#token=[A-Za-z0-9_-]{43}$/), purpose: 'SET_UP', expiresAt: expect.any(String) })

    // No password yet: nothing signs in.
    expect((await call('/api/auth/signin', { body: { email: 'new.teacher@fadec.example', password: DEMO_PASSWORD } })).status).toBe(401)

    const token = tokenOf(link.url)
    const info = await call('/api/auth/password-link/check', { body: { token } })
    expect(info.json).toEqual({ email: 'new.teacher@fadec.example', name: 'Capt. New Teacher', purpose: 'SET_UP', expiresAt: link.expiresAt })
    expect((await call('/api/auth/password-link', { body: { token, password: 'short' } })).json.fieldErrors).toHaveProperty('password')
    expect((await call('/api/auth/password-link', { body: { token, password: 'new.teacher@fadec.example' } })).json.fieldErrors).toHaveProperty('password')
    const set = await call('/api/auth/password-link', { body: { token, password: 'clouds and fronts 2027' } })
    expect(set.status).toBe(200)

    // The link is used up.
    expect((await call('/api/auth/password-link', { body: { token, password: 'another passphrase here' } })).status).toBe(404)
    expect((await call('/api/auth/password-link/check', { body: { token } })).status).toBe(404)

    const cookie = await signIn({ email: 'new.teacher@fadec.example', password: 'clouds and fronts 2027' })
    const me = await call('/api/teacher/me', { cookie })
    expect(me.json).toEqual(expect.objectContaining({ name: 'Capt. New Teacher', department: 'Ground school' }))
    // A new teacher owns no courses yet, and sees none of anyone else's.
    expect((await call('/api/teacher/courses', { cookie })).json.items).toEqual([])
    expect((await call('/api/teacher/courses/crs-ppl', { cookie })).status).toBe(404)
  })

  it('creates a student with a student record, and refuses a taken student number', async () => {
    const admin = await adminCookie()
    const base = { email: 'new.student@fadec.example', name: 'New Student', roles: ['STUDENT'] }
    const missing = await call('/api/admin/accounts', { cookie: admin, body: base })
    expect(missing.status).toBe(422)
    expect(Object.keys(missing.json.fieldErrors).sort()).toEqual(['student.cohort', 'student.studentNo'])
    const taken = await call('/api/admin/accounts', { cookie: admin, body: { ...base, student: { studentNo: 'PPL-26-00001', cohort: 'PPL 2027-A' } } })
    expect(taken.json.fieldErrors['student.studentNo']).toMatch(/already in use/)

    const ok = await call('/api/admin/accounts', { cookie: admin, body: { ...base, student: { studentNo: 'ppl-27-00100', cohort: 'PPL 2027-A' } } })
    expect(ok.status).toBe(201)
    expect(ok.json.account).toEqual(expect.objectContaining({ roles: ['STUDENT'], studentNo: 'PPL-27-00100' }))
  })

  it('links an existing record with the same email instead of duplicating it', async () => {
    const db = testDb()
    await db.prepare(`INSERT INTO students (id, student_no, name, email, cohort, created_at) VALUES ('s-legacy', 'PPL-25-00500', 'Legacy Student', 'legacy@fadec.example', 'PPL 2025', '2025-01-01T00:00:00.000Z')`).run()
    const res = await call('/api/admin/accounts', { cookie: await adminCookie(), body: { email: 'legacy@fadec.example', name: 'Legacy Student', roles: ['STUDENT'] } })
    expect(res.status).toBe(201)
    expect(res.json.account.studentProfileId).toBe('s-legacy')
  })

  it('validates the account fields and refuses a duplicate email', async () => {
    const admin = await adminCookie()
    const bad = await call('/api/admin/accounts', { cookie: admin, body: { email: 'nope', name: '', roles: [] } })
    expect(Object.keys(bad.json.fieldErrors).sort()).toEqual(['email', 'name', 'roles'])
    expect((await call('/api/admin/accounts', { cookie: admin, body: { email: 'x@fadec.example', name: 'X', roles: ['SUPER_ADMIN'] } })).json.fieldErrors).toHaveProperty('roles')
    const dup = await call('/api/admin/accounts', { cookie: admin, body: { email: 'PRIYA.NAIR@fadec.example', name: 'Priya', roles: ['STUDENT'] } })
    expect(dup.json.fieldErrors.email).toMatch(/already exists/)
  })
})

describe('managing an account', () => {
  it('suspends an account, which ends its sessions at once, and reactivates it', async () => {
    const admin = await adminCookie()
    const victim = await signIn({ email: 'elena.petrova@fadec.example' })
    expect((await call('/api/student/me', { cookie: victim })).status).toBe(200)

    const suspended = await call('/api/admin/accounts/usr-u-013', { cookie: admin, method: 'PATCH', body: { status: 'SUSPENDED' } })
    expect(suspended.status).toBe(200)
    expect(suspended.json).toEqual(expect.objectContaining({ status: 'SUSPENDED', activeSessions: 0 }))
    expect((await call('/api/student/me', { cookie: victim })).status).toBe(401)
    expect((await call('/api/admin/accounts/usr-u-013/password-link', { cookie: admin, method: 'POST' })).status).toBe(409)

    await call('/api/admin/accounts/usr-u-013', { cookie: admin, method: 'PATCH', body: { status: 'ACTIVE' } })
    expect((await call('/api/auth/signin', { body: { email: 'elena.petrova@fadec.example', password: DEMO_PASSWORD } })).status).toBe(200)
    // The old session does not come back.
    expect((await call('/api/student/me', { cookie: victim })).status).toBe(401)
  })

  it('will not let an admin suspend themselves or drop their own admin role', async () => {
    const admin = await adminCookie()
    expect((await call('/api/admin/accounts/usr-admin', { cookie: admin, method: 'PATCH', body: { status: 'SUSPENDED' } })).json.fieldErrors).toHaveProperty('status')
    expect((await call('/api/admin/accounts/usr-admin', { cookie: admin, method: 'PATCH', body: { roles: ['TEACHER'] } })).json.fieldErrors).toHaveProperty('roles')
  })

  it('changes roles: removing one closes that workspace, adding one needs its record', async () => {
    const admin = await adminCookie()
    const cookie = await signIn({ email: 'tom.hughes@fadec.example' })
    expect((await call('/api/student/me', { cookie })).status).toBe(200)

    const needsProfile = await call('/api/admin/accounts/usr-u-014', { cookie: admin, method: 'PATCH', body: { roles: ['STUDENT', 'TEACHER'] } })
    expect(Object.keys(needsProfile.json.fieldErrors).sort()).toEqual(['teacher.department', 'teacher.headline'])

    const both = await call('/api/admin/accounts/usr-u-014', {
      cookie: admin,
      method: 'PATCH',
      body: { roles: ['STUDENT', 'TEACHER'], teacher: { department: 'Ground school', headline: 'Teaching assistant' } },
    })
    expect(both.json.roles).toEqual(['TEACHER', 'STUDENT'])
    expect((await call('/api/teacher/me', { cookie })).status).toBe(200)

    await call('/api/admin/accounts/usr-u-014', { cookie: admin, method: 'PATCH', body: { roles: ['TEACHER'] } })
    expect((await call('/api/student/me', { cookie })).status).toBe(401)
    // The student record stays: the teaching history is never deleted with a role.
    expect((await call('/api/admin/accounts', { cookie: admin })).json.items.find((a: { id: string }) => a.id === 'usr-u-014').studentProfileId).toBe('u-014')
  })

  it('issues a reset link that replaces the password and ends every session', async () => {
    const admin = await adminCookie()
    const email = 'nia.campbell@fadec.example'
    const cookie = await signIn({ email })
    const first = await call('/api/admin/accounts/usr-u-015/password-link', { cookie: admin, method: 'POST' })
    expect(first.json.link.purpose).toBe('RESET')
    // A newer link retires the older one.
    const second = await call('/api/admin/accounts/usr-u-015/password-link', { cookie: admin, method: 'POST' })
    expect((await call('/api/auth/password-link/check', { body: { token: tokenOf(first.json.link.url) } })).status).toBe(404)

    expect((await call('/api/auth/password-link', { body: { token: tokenOf(second.json.link.url), password: 'reset passphrase 2026' } })).status).toBe(200)
    expect((await call('/api/student/me', { cookie })).status).toBe(401)
    expect((await call('/api/auth/signin', { body: { email, password: DEMO_PASSWORD } })).status).toBe(401)
    expect((await call('/api/auth/signin', { body: { email, password: 'reset passphrase 2026' } })).status).toBe(200)
  })

  it('ends all of an account’s sessions on request', async () => {
    const cookie = await signIn({ email: 'marcus.lee@fadec.example' })
    const res = await call('/api/admin/accounts/usr-u-016/revoke-sessions', { cookie: await adminCookie(), method: 'POST' })
    expect(res.json.ended).toBeGreaterThanOrEqual(1)
    expect((await call('/api/student/me', { cookie })).status).toBe(401)
  })

  it('answers an unknown account as not found', async () => {
    const admin = await adminCookie()
    expect((await call('/api/admin/accounts/usr-nope', { cookie: admin, method: 'PATCH', body: { name: 'X' } })).status).toBe(404)
    expect((await call('/api/admin/accounts/usr-nope/password-link', { cookie: admin, method: 'POST' })).status).toBe(404)
  })

  it('records every change in the audit log', async () => {
    const actions = await call('/api/admin/actions', { cookie: await adminCookie() })
    expect(actions.status).toBe(200)
    const kinds = new Set(actions.json.items.map((a: { action: string }) => a.action))
    for (const kind of ['ACCOUNT_CREATED', 'PASSWORD_LINK_CREATED', 'ACCOUNT_SUSPENDED', 'ACCOUNT_REACTIVATED', 'ROLES_CHANGED', 'SESSIONS_REVOKED']) expect(kinds, kind).toContain(kind)
    expect(actions.json.items.every((a: { actorEmail: string }) => a.actorEmail === 'admin@fadec.example')).toBe(true)
    expect(JSON.stringify(actions.json)).not.toMatch(/#token=/)
  })
})

describe('password links', () => {
  it('rejects a made-up token, and limits guessing per connection', async () => {
    const ip = '192.0.2.50'
    for (let i = 0; i < 20; i += 1) {
      const res = await call('/api/auth/password-link/check', { body: { token: `${'x'.repeat(42)}${i % 10}` }, ip })
      expect(res.status).toBe(404)
    }
    expect((await call('/api/auth/password-link/check', { body: { token: 'y'.repeat(43) }, ip })).status).toBe(429)
  })

  it('expires a reset link after an hour', async () => {
    const admin = await adminCookie()
    const res = await call('/api/admin/accounts/usr-u-017/password-link', { cookie: admin, method: 'POST' })
    await testDb().prepare(`UPDATE password_links SET expires_at = '2000-01-01T00:00:00.000Z' WHERE user_id = 'usr-u-017'`).run()
    expect((await call('/api/auth/password-link', { body: { token: tokenOf(res.json.link.url), password: 'too late passphrase' } })).status).toBe(404)
  })
})
