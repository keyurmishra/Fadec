import { describe, expect, it } from 'vitest'

import { EVENTS, PROGRAMMES } from '../src/content'
import { submitApplication } from '../src/worker/admissions'
import { adminCookie, call, signIn, studentCookie, teacherCookie, testDb } from './harness'

/*
  M3: applications from the public site are stored and reviewed by the admin,
  who creates the student's account once one is accepted. RSVPs and newsletter
  sign-ups are stored too.
*/
const today = new Date().toISOString().slice(0, 10)
// Intakes come from the site's static list, so pick by date rather than by id.
const intakes = PROGRAMMES.flatMap((p) => p.cohorts.filter((c) => c.taken < c.seats).map((c) => ({ programme: p.slug, cohort: c })))
const open = intakes.find((i) => i.cohort.deadline >= today)!
const late = intakes.find((i) => i.cohort.deadline < today && i.cohort.start > today)
const started = intakes.find((i) => i.cohort.start <= today)

let n = 0
const application = (over: Record<string, unknown> = {}) => ({
  programme: open.programme,
  cohort: open.cohort.id,
  firstName: 'Ada',
  lastName: 'Applicant',
  email: `ada.applicant${++n}@example.com`,
  phone: '+44 7700 900123',
  country: 'United Kingdom',
  dob: '1999-04-02',
  medicalClass: 'Class 2',
  licenceHeld: 'None yet',
  loggedHours: '12',
  experience: 'Glider pilot for two summers.',
  statement: 'I have wanted to fly since I was a child. '.repeat(5),
  funding: 'self',
  consent: true,
  ...over,
})

async function submit(over: Record<string, unknown> = {}) {
  const res = await call('/api/applications', { body: application(over) })
  expect(res.status).toBe(201)
  const list = await call('/api/admin/applications', { cookie: await adminCookie() })
  return list.json.items.find((a: { ref: string }) => a.ref === res.json.ref) as { id: string; ref: string; email: string }
}

const setStatus = async (id: string, status: string, note?: string) =>
  call(`/api/admin/applications/${id}/status`, { cookie: await adminCookie(), body: { status, note } })

describe('submitting an application', () => {
  it('stores every answer and returns a readable reference', async () => {
    const res = await call('/api/applications', { body: application({ email: 'Store.Me@Example.com' }) })
    expect(res.status).toBe(201)
    expect(res.json).toEqual({ ok: true, ref: expect.stringMatching(/^APP-\d{2}-[A-HJ-NP-Z2-9]{6}$/) })

    const row = await testDb().prepare(`SELECT * FROM applications WHERE ref = ?1`).bind(res.json.ref).first<Record<string, unknown>>()
    expect(row).toEqual(
      expect.objectContaining({ email: 'store.me@example.com', programme: open.programme, cohort: open.cohort.id, logged_hours: 12, status: 'PENDING', late: 0, user_id: null }),
    )
    const history = await testDb().prepare(`SELECT kind, to_status, actor_user_id FROM application_events WHERE application_id = ?1`).bind(row!.id).all()
    expect(history.results).toEqual([{ kind: 'SUBMITTED', to_status: 'PENDING', actor_user_id: null }])
  })

  it('refuses an unknown course or intake and one that has already started', async () => {
    const unknown = await call('/api/applications', { body: application({ programme: 'no-such-course' }) })
    expect(unknown.status).toBe(422)
    expect(unknown.json.fieldErrors.programme).toBe('Choose a course.')
    const noIntake = await call('/api/applications', { body: application({ cohort: 'no-such-intake' }) })
    expect(noIntake.json.fieldErrors.cohort).toBe('Choose an intake.')
    if (started) {
      const res = await call('/api/applications', { body: application({ programme: started.programme, cohort: started.cohort.id }) })
      expect(res.status).toBe(422)
      expect(res.json.fieldErrors.cohort).toBe('This intake has already started. Choose a later one.')
    }
    expect((await testDb().prepare(`SELECT COUNT(*) AS n FROM applications WHERE programme = 'no-such-course'`).first<{ n: number }>())!.n).toBe(0)
  })

  it('accepts an application after the deadline and marks it late', async () => {
    // Pretend today is the day after the open intake's deadline, still before it starts.
    const dayAfter = Date.parse(`${open.cohort.deadline}T12:00:00Z`) + 864e5
    expect(new Date(dayAfter).toISOString().slice(0, 10) < open.cohort.start).toBe(true)
    const result = await submitApplication(testDb(), application(), dayAfter)
    expect(result.ok).toBe(true)
    const row = await testDb().prepare(`SELECT late FROM applications WHERE ref = ?1`).bind((result as { ref: string }).ref).first<{ late: number }>()
    expect(row!.late).toBe(1)
    if (late) {
      const res = await call('/api/applications', { body: application({ programme: late.programme, cohort: late.cohort.id }) })
      expect(res.status).toBe(201)
    }
  })

  it('keeps a second application from the same person and flags both as possible duplicates', async () => {
    const first = await submit({ email: 'twice@example.com' })
    const second = await submit({ email: 'twice@example.com' })
    expect(first.ref).not.toBe(second.ref)
    const list = await call('/api/admin/applications', { cookie: await adminCookie() })
    const mine = list.json.items.filter((a: { email: string }) => a.email === 'twice@example.com')
    expect(mine).toHaveLength(2)
    expect(mine.every((a: { possibleDuplicate: boolean }) => a.possibleDuplicate)).toBe(true)
  })
})

describe('reviewing applications', () => {
  it('answers 401 without a session and 404 to teachers and students', async () => {
    const app = await submit()
    expect((await call('/api/admin/applications')).status).toBe(401)
    for (const cookie of [await teacherCookie(), await studentCookie()]) {
      expect((await call('/api/admin/applications', { cookie })).status).toBe(404)
      expect((await call(`/api/admin/applications/${app.id}`, { cookie })).status).toBe(404)
      expect((await call(`/api/admin/applications/${app.id}/status`, { cookie, body: { status: 'UNDER_REVIEW' } })).status).toBe(404)
      expect((await call('/api/admin/rsvps', { cookie })).status).toBe(404)
      expect((await call('/api/admin/subscribers', { cookie })).status).toBe(404)
    }
    expect((await call('/api/admin/applications/app-nope', { cookie: await adminCookie() })).status).toBe(404)
  })

  it('lists with counts per status and filters by status and course', async () => {
    const app = await submit()
    const all = await call('/api/admin/applications', { cookie: await adminCookie() })
    expect(all.json.counts).toEqual({ PENDING: expect.any(Number), UNDER_REVIEW: expect.any(Number), ACCEPTED: expect.any(Number), REJECTED: expect.any(Number) })
    const pending = await call('/api/admin/applications?status=PENDING', { cookie: await adminCookie() })
    expect(pending.json.items.every((a: { status: string }) => a.status === 'PENDING')).toBe(true)
    expect(pending.json.items.some((a: { id: string }) => a.id === app.id)).toBe(true)
    const other = await call('/api/admin/applications?programme=no-such-course', { cookie: await adminCookie() })
    expect(other.json.items).toEqual([])
    expect(other.json.counts).toEqual(all.json.counts)
  })

  it('shows every answer and moves through the review path with history', async () => {
    const app = await submit()
    const detail = await call(`/api/admin/applications/${app.id}`, { cookie: await adminCookie() })
    expect(detail.json).toEqual(
      expect.objectContaining({ status: 'PENDING', medicalClass: 'Class 2', loggedHours: 12, funding: 'self', allowedNext: ['UNDER_REVIEW'], accountSuggestion: null }),
    )

    // Pending cannot be decided without review.
    const skip = await setStatus(app.id, 'ACCEPTED')
    expect(skip.status).toBe(422)
    expect(skip.json.fieldErrors.status).toBe('An application that is pending cannot move to accepted.')

    expect((await setStatus(app.id, 'UNDER_REVIEW')).json.allowedNext).toEqual(['ACCEPTED', 'REJECTED'])
    const note = await call(`/api/admin/applications/${app.id}/notes`, { cookie: await adminCookie(), body: { note: 'Called the applicant: medical booked.' } })
    expect(note.status).toBe(201)
    const rejected = await setStatus(app.id, 'REJECTED')
    expect(rejected.json.status).toBe('REJECTED')

    // Reopening a decision needs a reason.
    const bare = await setStatus(app.id, 'UNDER_REVIEW')
    expect(bare.json.fieldErrors.note).toBe('Say why this decision is being reopened.')
    const reopened = await setStatus(app.id, 'UNDER_REVIEW', 'Medical certificate arrived.')
    expect(reopened.json.status).toBe('UNDER_REVIEW')
    expect(reopened.json.history.map((h: { kind: string; toStatus: string | null }) => `${h.kind}:${h.toStatus ?? ''}`)).toEqual([
      'SUBMITTED:PENDING',
      'STATUS_CHANGED:UNDER_REVIEW',
      'NOTE:',
      'STATUS_CHANGED:REJECTED',
      'STATUS_CHANGED:UNDER_REVIEW',
    ])
    expect(reopened.json.history[2]).toEqual(expect.objectContaining({ actorEmail: 'admin@fadec.example', note: 'Called the applicant: medical booked.' }))
  })

  it('refuses an empty note and an unknown status', async () => {
    const app = await submit()
    expect((await call(`/api/admin/applications/${app.id}/notes`, { cookie: await adminCookie(), body: { note: '  ' } })).json.fieldErrors.note).toBe('Write a note first.')
    expect((await setStatus(app.id, 'MAYBE')).status).toBe(422)
  })
})

describe('creating the student account from an accepted application', () => {
  it('needs an accepted application, suggests a student number and links the account', async () => {
    const app = await submit({ firstName: 'Grace', lastName: 'Newstudent' })
    const early = await call(`/api/admin/applications/${app.id}/account`, { cookie: await adminCookie(), body: { studentNo: 'PPL-27-00001', cohort: 'PPL' } })
    expect(early.status).toBe(409)

    await setStatus(app.id, 'UNDER_REVIEW')
    const accepted = await setStatus(app.id, 'ACCEPTED')
    const suggestion = accepted.json.accountSuggestion
    expect(suggestion.studentNo).toMatch(/^[A-Z]{2,4}-\d{2}-\d{5}$/)
    expect(suggestion.cohort).toContain(open.cohort.label)

    const bad = await call(`/api/admin/applications/${app.id}/account`, { cookie: await adminCookie(), body: { studentNo: 'nope', cohort: suggestion.cohort } })
    expect(bad.json.fieldErrors['student.studentNo']).toBe('Student numbers look like PPL-26-00001.')

    const made = await call(`/api/admin/applications/${app.id}/account`, { cookie: await adminCookie(), body: suggestion })
    expect(made.status).toBe(201)
    expect(made.json.account).toEqual(expect.objectContaining({ email: app.email, name: 'Grace Newstudent', roles: ['STUDENT'], studentNo: suggestion.studentNo, hasPassword: false }))
    expect(made.json.link.purpose).toBe('SET_UP')

    const after = await call(`/api/admin/applications/${app.id}`, { cookie: await adminCookie() })
    expect(after.json.accountUserId).toBe(made.json.account.id)
    expect(after.json.allowedNext).toEqual([])
    expect(after.json.accountSuggestion).toBeNull()
    expect(after.json.history.at(-1).kind).toBe('ACCOUNT_CREATED')

    // Once only, and the decision can no longer be reopened.
    expect((await call(`/api/admin/applications/${app.id}/account`, { cookie: await adminCookie(), body: suggestion })).status).toBe(409)
    expect((await setStatus(app.id, 'UNDER_REVIEW', 'Changed our mind')).json.fieldErrors.status).toBe(
      'An account was made from this application. Manage it under Accounts instead.',
    )

    // The set-up link signs the new student into the portal.
    const token = made.json.link.url.split('#token=')[1]
    expect((await call('/api/auth/password-link', { body: { token, password: 'a long new password' } })).status).toBe(200)
    const cookie = await signIn({ email: app.email, password: 'a long new password' })
    expect((await call('/api/student/me', { cookie })).status).toBe(200)
  })

  it('refuses when an account with that email already exists', async () => {
    const app = await submit({ email: 'priya.nair@fadec.example' })
    await setStatus(app.id, 'UNDER_REVIEW')
    await setStatus(app.id, 'ACCEPTED')
    const res = await call(`/api/admin/applications/${app.id}/account`, { cookie: await adminCookie(), body: { studentNo: 'PPL-27-09999', cohort: 'PPL' } })
    expect(res.status).toBe(409)
    expect(res.json.error).toBe('An account with this email already exists. Give it the Student role under Accounts instead.')
  })
})

describe('RSVPs and newsletter sign-ups', () => {
  const upcoming = EVENTS.find((e) => e.date >= today && e.taken < e.seats)!
  const past = EVENTS.find((e) => e.date < today && e.taken < e.seats)

  it('stores an RSVP once per email and lists it for the admin', async () => {
    const first = await call('/api/rsvp', { body: { event: upcoming.id, name: 'Ada Pilot', email: 'Ada.Rsvp@example.com' } })
    expect(first.status).toBe(201)
    expect(first.json.ref).toMatch(/^RSVP-\d{2}-[A-HJ-NP-Z2-9]{6}$/)
    const again = await call('/api/rsvp', { body: { event: upcoming.id, name: 'Ada Pilot', email: 'ada.rsvp@example.com' } })
    expect(again.json.ref).toBe(first.json.ref)

    const list = await call('/api/admin/rsvps', { cookie: await adminCookie() })
    const ev = list.json.events.find((e: { id: string }) => e.id === upcoming.id)
    expect(ev.past).toBe(false)
    expect(ev.registrations).toEqual([expect.objectContaining({ ref: first.json.ref, name: 'Ada Pilot', email: 'ada.rsvp@example.com' })])
  })

  it.runIf(past)('refuses an RSVP for an event that has already happened', async () => {
    const res = await call('/api/rsvp', { body: { event: past!.id, name: 'Ada Pilot', email: 'ada@example.com' } })
    expect(res.status).toBe(422)
    expect(res.json.fieldErrors.event).toBe('This event has already taken place.')
  })

  it('stores a newsletter sign-up once', async () => {
    expect((await call('/api/subscribe', { body: { email: 'Reader@Example.com' } })).status).toBe(200)
    expect((await call('/api/subscribe', { body: { email: 'reader@example.com' } })).status).toBe(200)
    const list = await call('/api/admin/subscribers', { cookie: await adminCookie() })
    expect(list.json.items.filter((s: { email: string }) => s.email === 'reader@example.com')).toHaveLength(1)
  })
})
