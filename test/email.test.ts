import { describe, expect, it } from 'vitest'

import { PROGRAMMES } from '../src/content'
import { adminCookie, call, signIn, studentCookie, teacherCookie, testDb } from './harness'

/*
  M9: what each event writes to the outbox. The routes run in LOG mode, as
  locally. Delivery happens after the response in a Worker, and the tests have
  no execution context, so rows stay QUEUED here and the stored row is what is
  checked: who it goes to, what it says, and what it never contains.
*/
type Outbox = { id: string; kind: string; to_email: string; to_user_id: string | null; subject: string; body: string; status: string; note: string | null; dedupe_key: string }
const rows = async (kind: string) => (await testDb().prepare(`SELECT * FROM email_outbox WHERE kind = ?1 ORDER BY created_at, id`).bind(kind).all<Outbox>()).results
const office = async (path: string, body?: unknown, method?: string) => call(`/api/admin${path}`, { cookie: await adminCookie(), body, method })
const tokenIn = (body: string) => /#token=([A-Za-z0-9_-]{43})/.exec(body)?.[1]

const THEO = { email: 'theo.bennett@fadec.example', password: 'fadec-demo-2026' } // crs-ppl
const LILY = 'lily.zhang@fadec.example' // crs-mcc

describe('password links', () => {
  it('emails the set-up link of a new account, and says so', async () => {
    const res = await office('/accounts', { email: 'New.Instructor@Example.com', name: 'Rhea Kapoor', roles: ['TEACHER'], teacher: { department: 'Ground school', headline: 'Meteorology' } })
    expect(res.status, JSON.stringify(res.json)).toBe(201)
    expect(res.json.email).toEqual({ status: 'QUEUED', to: 'new.instructor@example.com' })

    const [mail] = (await rows('PASSWORD_LINK')).filter((r) => r.to_email === 'new.instructor@example.com')
    expect(mail).toMatchObject({ status: 'QUEUED', subject: 'Set your FADEC password', to_user_id: res.json.account.id })
    expect(mail.body).toContain('Hello Rhea Kapoor')
    expect(tokenIn(mail.body)).toBe(tokenIn(res.json.link.url))

    // The emailed link works: the person sets a password with it.
    const set = await call('/api/auth/password-link', { body: { token: tokenIn(mail.body), password: 'a-long-new-password-42' } })
    expect(set.status, JSON.stringify(set.json)).toBe(200)
    await signIn({ email: 'new.instructor@example.com', password: 'a-long-new-password-42' })
  })

  it('emails a new link from Accounts, and never shows its body in the outbox view', async () => {
    const theo = (await office('/accounts')).json.items.find((a: { email: string }) => a.email === THEO.email)
    const res = await office(`/accounts/${theo.id}/password-link`, {})
    expect(res.json.email).toEqual({ status: 'QUEUED', to: THEO.email })
    const mail = (await rows('PASSWORD_LINK')).find((r) => r.to_email === THEO.email)!
    expect(mail.subject).toBe('Reset your FADEC password')

    const view = await office('/email')
    const listed = view.json.items.find((i: { id: string }) => i.id === mail.id)
    expect(listed).toMatchObject({ kind: 'PASSWORD_LINK', body: null })
    expect(JSON.stringify(view.json)).not.toContain(tokenIn(mail.body)!)
  })

  it('keeps the email as skipped, without the link, when email is off', async () => {
    const res = await call('/api/admin/accounts', {
      cookie: await adminCookie(),
      email: { EMAIL_MODE: 'off' },
      body: { email: 'quiet.person@example.com', name: 'Quiet Person', roles: ['STUDENT'], student: { studentNo: 'PPL-26-00901', cohort: 'PPL 2026' } },
    })
    expect(res.status, JSON.stringify(res.json)).toBe(201)
    expect(res.json.email).toEqual({ status: 'NOT_SENT', to: 'quiet.person@example.com' })
    const mail = (await rows('PASSWORD_LINK')).find((r) => r.to_email === 'quiet.person@example.com')!
    expect(mail).toMatchObject({ status: 'SKIPPED', body: '', note: 'Email is off in this environment.' })
  })
})

describe('email me a reset link', () => {
  it('is offered only where email works', async () => {
    expect((await call('/api/auth/options')).json).toEqual({ emailReset: true })
    expect((await call('/api/auth/options', { email: { EMAIL_MODE: 'off' } })).json).toEqual({ emailReset: false })
    expect((await call('/api/auth/password-reset', { body: { email: THEO.email }, email: { EMAIL_MODE: 'off' } })).status).toBe(409)
  })

  it('answers the same for any address, emails only real active accounts, and the link resets the password', async () => {
    const before = (await rows('PASSWORD_LINK')).length
    const unknown = await call('/api/auth/password-reset', { body: { email: 'nobody@example.com' } })
    expect(unknown).toMatchObject({ status: 200, json: { ok: true } })
    expect(await rows('PASSWORD_LINK')).toHaveLength(before)
    expect((await call('/api/auth/password-reset', { body: { email: 'not an email' } })).status).toBe(422)

    const SAM = 'sam.whitfield@fadec.example'
    const known = await call('/api/auth/password-reset', { body: { email: 'Sam.Whitfield@fadec.example ' } })
    expect(known.json).toEqual(unknown.json)
    const mail = (await rows('PASSWORD_LINK')).filter((r) => r.to_email === SAM).at(-1)!
    expect(mail.subject).toBe('Reset your FADEC password')
    expect(mail.body).toContain('If you did not ask for this')

    const set = await call('/api/auth/password-link', { body: { token: tokenIn(mail.body), password: 'sams-brand-new-password' } })
    expect(set.status).toBe(200)
    await signIn({ email: SAM, password: 'sams-brand-new-password' })
  })

  it('is limited per email address, whoever asks', async () => {
    const email = 'priya.nair@fadec.example'
    for (let i = 0; i < 3; i++) expect((await call('/api/auth/password-reset', { body: { email } })).status).toBe(200)
    const limited = await call('/api/auth/password-reset', { body: { email } })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBeTruthy()
  })

  it('sends nothing for a suspended account', async () => {
    const quiet = (await office('/accounts')).json.items.find((a: { email: string }) => a.email === 'quiet.person@example.com')
    await office(`/accounts/${quiet.id}`, { status: 'SUSPENDED' }, 'PATCH')
    const before = (await rows('PASSWORD_LINK')).filter((r) => r.to_email === 'quiet.person@example.com').length
    expect((await call('/api/auth/password-reset', { body: { email: 'quiet.person@example.com' } })).status).toBe(200)
    expect((await rows('PASSWORD_LINK')).filter((r) => r.to_email === 'quiet.person@example.com')).toHaveLength(before)
  })
})

describe('email preferences', () => {
  it('start on, can be turned off, and need a session', async () => {
    expect((await call('/api/auth/email-preferences')).status).toBe(401)
    const cookie = await studentCookie(THEO)
    expect((await call('/api/auth/email-preferences', { cookie })).json).toEqual({ announcements: true, marks: true })
    expect((await call('/api/auth/email-preferences', { cookie, method: 'PUT', body: { announcements: 'no' } })).status).toBe(422)
    const saved = await call('/api/auth/email-preferences', { cookie, method: 'PUT', body: { announcements: false, marks: true } })
    expect(saved.json).toEqual({ announcements: false, marks: true })
    expect((await call('/api/auth/email-preferences', { cookie })).json).toEqual({ announcements: false, marks: true })
  })
})

describe('announcements', () => {
  const post = async (body: Record<string, unknown>) => {
    const res = await call('/api/teacher/announcements', { cookie: await teacherCookie(), body: { title: 'Ground school moves to Room 4', body: 'From Monday we meet in Room 4.', courseIds: ['crs-ppl'], ...body } })
    expect(res.status, JSON.stringify(res.json)).toBe(201)
    return res.json as { id: string; audienceCount: number }
  }
  const audienceEmails = async () =>
    (
      await testDb()
        .prepare(
          `SELECT u.email FROM students s JOIN users u ON u.id = s.user_id JOIN course_enrolments e ON e.student_id = s.id
            WHERE e.course_id = 'crs-ppl' AND e.status = 'ACTIVE' AND u.status = 'ACTIVE' ORDER BY u.email`,
        )
        .all<{ email: string }>()
    ).results.map((r) => r.email)

  it('emails the course’s students once, on publishing, minus anyone who turned them off', async () => {
    const draft = await post({ title: 'Draft for now', publish: false })
    expect((await rows('ANNOUNCEMENT')).filter((r) => r.dedupe_key.includes(draft.id))).toHaveLength(0)

    await call(`/api/teacher/announcements/${draft.id}`, { cookie: await teacherCookie(), method: 'PATCH', body: { publish: true } })
    const sent = (await rows('ANNOUNCEMENT')).filter((r) => r.dedupe_key.includes(draft.id))
    const expected = (await audienceEmails()).filter((e) => e !== THEO.email) // Theo turned announcements off above
    expect(sent.map((r) => r.to_email).sort()).toEqual(expected)
    expect(sent.map((r) => r.to_email)).not.toContain(LILY)
    expect(sent[0].subject).toBe('New announcement: Draft for now')
    expect(sent[0].body).toContain('Capt. Naveen Rao posted an announcement.')
    expect(sent[0].body).toContain('/learn/announcements')
    expect(sent[0].body).toContain('/account')

    // An edit after publishing is not emailed again.
    await call(`/api/teacher/announcements/${draft.id}`, { cookie: await teacherCookie(), method: 'PATCH', body: { title: 'Draft for now (corrected)' } })
    expect((await rows('ANNOUNCEMENT')).filter((r) => r.dedupe_key.includes(draft.id))).toHaveLength(sent.length)
  })

  it('emails teachers only when an academy notice includes them', async () => {
    const res = await office('/announcements', { scope: 'ACADEMY', includeTeachers: true, title: 'Academy closed on Friday', body: 'The academy is closed this Friday.', publish: true })
    expect(res.status, JSON.stringify(res.json)).toBe(201)
    const sent = (await rows('ANNOUNCEMENT')).filter((r) => r.dedupe_key.includes(res.json.id))
    const to = sent.map((r) => r.to_email)
    expect(to).toContain('naveen.rao@fadec.example')
    expect(to).toContain(LILY)
    expect(sent.find((r) => r.to_email === 'naveen.rao@fadec.example')!.body).toContain('/teach/announcements')
    expect(sent[0].body).toContain('Academy office posted an announcement.')
    expect(new Set(to).size).toBe(to.length)
  })
})

describe('returned marks', () => {
  it('emails the student when a mark is released, again after a correction, and not when they opted out', async () => {
    const cookie = await teacherCookie()
    const list = await call('/api/teacher/submissions', { cookie })
    const pending = list.json.items.filter((s: { status: string }) => s.status === 'PENDING')
    const owner = async (id: string) =>
      (await testDb()
        .prepare(`SELECT u.email, u.id FROM assignment_submissions sub JOIN students s ON s.id = sub.student_user_id JOIN users u ON u.id = s.user_id WHERE sub.id = ?1`)
        .bind(id)
        .first<{ email: string; id: string }>())!

    const first = pending[0]
    const path = `/api/teacher/submissions/${first.id}`
    await call(path, { cookie, method: 'PATCH', body: { score: 1, feedback: 'Good start.' } })
    expect((await call(`${path}/publish`, { cookie, method: 'POST' })).status).toBe(200)
    const mails = (await rows('MARK_RETURNED')).filter((r) => r.dedupe_key.startsWith(`mark:${first.id}:`))
    expect(mails).toHaveLength(1)
    expect(mails[0].to_email).toBe((await owner(first.id)).email)
    expect(mails[0].subject).toBe(`Your mark for ${first.assignmentTitle} is ready`)
    // The mark itself stays in the portal.
    expect(mails[0].body).not.toMatch(/\b1\s*\/|score/i)
    expect(mails[0].body).not.toContain('Good start.')

    await call(`${path}/withdraw`, { cookie, method: 'POST', body: { reason: 'Re-marking.' } })
    await call(path, { cookie, method: 'PATCH', body: { score: 2 } })
    await call(`${path}/publish`, { cookie, method: 'POST' })
    expect((await rows('MARK_RETURNED')).filter((r) => r.dedupe_key.startsWith(`mark:${first.id}:`))).toHaveLength(2)

    const second = pending.find((s: { id: string }) => s.id !== first.id)
    if (second) {
      const who = await owner(second.id)
      await testDb().prepare(`INSERT OR REPLACE INTO email_preferences (user_id, announcements, marks, updated_at) VALUES (?1, 1, 0, ?2)`).bind(who.id, new Date().toISOString()).run()
      await call(`/api/teacher/submissions/${second.id}`, { cookie, method: 'PATCH', body: { score: 1 } })
      expect((await call(`/api/teacher/submissions/${second.id}/publish`, { cookie, method: 'POST' })).status).toBe(200)
      expect((await rows('MARK_RETURNED')).filter((r) => r.dedupe_key.startsWith(`mark:${second.id}:`))).toHaveLength(0)
    }
  })
})

describe('application decisions', () => {
  const today = new Date().toISOString().slice(0, 10)
  const intake = PROGRAMMES.flatMap((p) => p.cohorts.filter((c) => c.taken < c.seats && c.deadline >= today).map((c) => ({ programme: p, cohort: c })))[0]
  let n = 0
  async function submit() {
    const email = `decision${++n}@example.com`
    const res = await call('/api/applications', {
      body: {
        programme: intake.programme.slug,
        cohort: intake.cohort.id,
        firstName: 'Dev',
        lastName: 'Applicant',
        email,
        phone: '+44 7700 900123',
        country: 'United Kingdom',
        dob: '1999-04-02',
        medicalClass: 'Class 2',
        licenceHeld: 'None yet',
        loggedHours: '12',
        experience: 'Glider pilot.',
        statement: 'I have wanted to fly since I was a child. '.repeat(5),
        funding: 'self',
        consent: true,
      },
    })
    expect(res.status, JSON.stringify(res.json)).toBe(201)
    const list = await office('/applications')
    return { ...(list.json.items.find((a: { ref: string }) => a.ref === res.json.ref) as { id: string; ref: string }), email }
  }
  const decisionsTo = async (email: string) => (await rows('APPLICATION_DECISION')).filter((r) => r.to_email === email)

  it('emails the applicant on accept or reject, not on other moves, and not when the admin says not to', async () => {
    const a = await submit()
    await office(`/applications/${a.id}/status`, { status: 'UNDER_REVIEW' })
    expect(await decisionsTo(a.email)).toHaveLength(0)
    expect((await office(`/applications/${a.id}/status`, { status: 'ACCEPTED' })).status).toBe(200)
    const [accepted] = await decisionsTo(a.email)
    expect(accepted.subject).toBe(`Your FADEC application ${a.ref} has been accepted`)
    expect(accepted.body).toContain(intake.programme.title)
    expect(accepted.to_user_id).toBeNull()

    const b = await submit()
    await office(`/applications/${b.id}/status`, { status: 'UNDER_REVIEW' })
    expect((await office(`/applications/${b.id}/status`, { status: 'REJECTED', notify: false })).status).toBe(200)
    expect(await decisionsTo(b.email)).toHaveLength(0)

    const c = await submit()
    await office(`/applications/${c.id}/status`, { status: 'UNDER_REVIEW' })
    expect((await office(`/applications/${c.id}/status`, { status: 'REJECTED' })).status).toBe(200)
    const [rejected] = await decisionsTo(c.email)
    expect(rejected.subject).toBe(`Your FADEC application ${c.ref}`)
    expect(rejected.body).toContain('not able to offer you a place')
  })
})

describe('the email screen', () => {
  it('is for the office only', async () => {
    expect((await call('/api/admin/email')).status).toBe(401)
    expect((await call('/api/admin/email', { cookie: await teacherCookie() })).status).toBe(404)
    expect((await call('/api/admin/email/send', { cookie: await studentCookie(), method: 'POST', body: {} })).status).toBe(404)
  })

  it('shows the mode and counts, sends what is due, and sends a test email to the admin', async () => {
    const view = await office('/email')
    expect(view.json).toMatchObject({ mode: 'LOG', dailyCap: 100, from: 'FADEC <no-reply@fadec.example>' })
    expect(view.json.counts.QUEUED).toBeGreaterThan(0)

    const test = await office('/email/test', {})
    expect(test.status).toBe(201)
    const mine = (await rows('TEST')).at(-1)!
    expect(mine).toMatchObject({ to_email: 'admin@fadec.example', status: 'SENT' })

    const sent = await office('/email/send', {})
    expect(sent.json.overview.counts.QUEUED).toBe(0)
    // Sent password links keep no body.
    const links = await rows('PASSWORD_LINK')
    expect(links.filter((r) => r.status === 'SENT').every((r) => r.body === '')).toBe(true)
  })

  it('puts a failed email back in the queue, but never one that held a password link', async () => {
    const [ann] = await rows('ANNOUNCEMENT')
    await testDb().prepare(`UPDATE email_outbox SET status = 'FAILED', note = 'Resend answered 422' WHERE id = ?1`).bind(ann.id).run()
    const retried = await office(`/email/${ann.id}/retry`, {})
    expect(retried.status).toBe(200)
    expect((await testDb().prepare(`SELECT status FROM email_outbox WHERE id = ?1`).bind(ann.id).first<{ status: string }>())!.status).toBe('SENT')

    const [link] = await rows('PASSWORD_LINK')
    await testDb().prepare(`UPDATE email_outbox SET status = 'FAILED' WHERE id = ?1`).bind(link.id).run()
    expect((await office(`/email/${link.id}/retry`, {})).status).toBe(409)
    expect((await office(`/email/${ann.id}/retry`, {})).status).toBe(409) // already sent
    expect((await office('/email/eml-missing/retry', {})).status).toBe(404)
  })
})
