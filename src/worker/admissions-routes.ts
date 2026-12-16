/*
  /api/admin admissions routes (M3): review applications, add notes, create a
  student account from an accepted application, and read RSVPs and newsletter
  sign-ups. Mounted inside the admin app, so its admin check runs first: no
  session answers 401 and a non-admin gets 404.

  Every status change, note and account is written in one batch with its
  history row, and the status update is conditional on the status the admin
  saw, so two admins acting at once cannot both move the same application.
*/
import { Hono } from 'hono'

import { APPLICATION_STATUSES, type ApplicationStatus } from '../contracts/admissions'
import { isEmail, type FieldErrors } from '../shared/validation'
import {
  allowedNext,
  applicationDetail,
  applicationRow,
  eventRegistrations,
  eventStatement,
  listApplications,
  needsNote,
  subscribers,
} from './admissions'
import { createAccount, userByEmail } from './auth/accounts'
import { newId } from './auth/crypto'
import type { Caller } from './auth/identity'
import type { Env } from './env'
import { apiError, badJson, invalid } from './errors'
import { readBody, str } from './http'
import { PROGRAMMES } from '../content'
import { deliverSoon, emailSettings } from './email'
import { applicationDecisionEmail } from './notifications'

export const admissionsAdmin = new Hono<{ Bindings: Env; Variables: { admin: Caller } }>()

const iso = (ms: number) => new Date(ms).toISOString()
const NOT_FOUND = 'That application could not be found.'
const isStatus = (v: unknown): v is ApplicationStatus => APPLICATION_STATUSES.includes(v as ApplicationStatus)
const STATUS_LABEL: Record<ApplicationStatus, string> = { PENDING: 'Pending', UNDER_REVIEW: 'Under review', ACCEPTED: 'Accepted', REJECTED: 'Rejected' }

admissionsAdmin.get('/applications', async (c) => {
  c.header('cache-control', 'no-store')
  const status = c.req.query('status')
  const filter = {
    status: isStatus(status) ? status : undefined,
    programme: c.req.query('programme') || undefined,
    cohort: c.req.query('cohort') || undefined,
  }
  return c.json(await listApplications(c.env.DB, filter))
})

admissionsAdmin.get('/applications/:id', async (c) => {
  c.header('cache-control', 'no-store')
  const detail = await applicationDetail(c.env.DB, c.req.param('id'))
  return detail ? c.json(detail) : apiError(404, NOT_FOUND)
})

admissionsAdmin.post('/applications/:id/status', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const row = await applicationRow(db, c.req.param('id'))
  if (!row) return apiError(404, NOT_FOUND)
  const body = await readBody(c.req.raw)
  if (!body) return badJson()

  const to = body.status
  const note = str(body.note)
  const errors: FieldErrors = {}
  if (!isStatus(to)) errors.status = 'Choose Pending, Under review, Accepted or Rejected.'
  else if (!allowedNext(row.status, row.user_id !== null).includes(to)) {
    errors.status =
      row.status === 'ACCEPTED' && row.user_id
        ? 'An account was made from this application. Manage it under Accounts instead.'
        : `An application that is ${STATUS_LABEL[row.status].toLowerCase()} cannot move to ${STATUS_LABEL[to].toLowerCase()}.`
  } else if (needsNote(row.status, to) && !note) errors.note = 'Say why this decision is being reopened.'
  if (note.length > 2000) errors.note = 'Keep the note under 2,000 characters.'
  if (Object.keys(errors).length) return invalid(errors)

  // The applicant hears about an accept or reject unless the admin unticks it.
  const notify = (to === 'ACCEPTED' || to === 'REJECTED') && body.notify !== false
  const eventId = newId('ape')
  const now = Date.now()
  const [update] = await db.batch([
    db.prepare(`UPDATE applications SET status = ?3, updated_at = ?4 WHERE id = ?1 AND status = ?2`).bind(row.id, row.status, to, iso(now)),
    // Written only when the update above changed the row: a racing change by another admin leaves no history.
    db
      .prepare(
        `INSERT INTO application_events (id, application_id, at, actor_user_id, kind, from_status, to_status, note)
         SELECT ?1, ?2, ?3, ?4, 'STATUS_CHANGED', ?5, ?6, ?7
          WHERE EXISTS (SELECT 1 FROM applications WHERE id = ?2 AND status = ?6 AND updated_at = ?3)`,
      )
      .bind(eventId, row.id, iso(now), actor.user.id, row.status, to, note),
  ])
  if ((update.meta.changes ?? 0) !== 1) return apiError(409, 'Someone else changed this application. Reload it and try again.')
  if (notify) {
    const programmeTitle = PROGRAMMES.find((p) => p.slug === row.programme)?.title ?? row.programme
    await applicationDecisionEmail(db, emailSettings(c.env).mode, { ...row, programmeTitle }, to as 'ACCEPTED' | 'REJECTED', eventId, now).run()
    deliverSoon(c)
  }
  return c.json(await applicationDetail(db, row.id))
})

admissionsAdmin.post('/applications/:id/notes', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const row = await applicationRow(db, c.req.param('id'))
  if (!row) return apiError(404, NOT_FOUND)
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const note = str(body.note)
  if (!note) return invalid({ note: 'Write a note first.' })
  if (note.length > 2000) return invalid({ note: 'Keep the note under 2,000 characters.' })
  await eventStatement(db, row.id, actor.user.id, 'NOTE', null, null, note).run()
  return c.json(await applicationDetail(db, row.id), 201)
})

/** A student account for an accepted application, with a set-up link shown once. */
admissionsAdmin.post('/applications/:id/account', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const row = await applicationRow(db, c.req.param('id'))
  if (!row) return apiError(404, NOT_FOUND)
  if (row.status !== 'ACCEPTED') return apiError(409, 'Accept the application before creating an account.')
  if (row.user_id) return apiError(409, 'An account was already made from this application.')
  const body = await readBody(c.req.raw)
  if (!body) return badJson()

  const email = row.email
  if (!isEmail(email)) return invalid({ email: 'The application’s email address is not valid.' })
  if (await userByEmail(db, email)) {
    return apiError(409, 'An account with this email already exists. Give it the Student role under Accounts instead.')
  }

  const now = Date.now()
  const created = await createAccount(
    db,
    actor.user.id,
    { email, name: `${row.first_name} ${row.last_name}`.trim().slice(0, 80), roles: ['STUDENT'], student: { studentNo: str(body.studentNo), cohort: str(body.cohort) } },
    new URL(c.req.url).origin,
    (userId) => [
      db.prepare(`UPDATE applications SET user_id = ?2, updated_at = ?3 WHERE id = ?1 AND user_id IS NULL AND status = 'ACCEPTED'`).bind(row.id, userId, iso(now)),
      eventStatement(db, row.id, actor.user.id, 'ACCOUNT_CREATED', null, null, 'Student account created, set-up link issued.', now),
    ],
    now,
    emailSettings(c.env).mode,
  )
  if (!created.ok) return invalid(Object.fromEntries(created.problems.map((p) => [p.field, p.message])))
  deliverSoon(c)
  return c.json({ account: created.account, link: created.link, email: created.email }, 201)
})

admissionsAdmin.get('/rsvps', async (c) => {
  c.header('cache-control', 'no-store')
  return c.json(await eventRegistrations(c.env.DB))
})

admissionsAdmin.get('/subscribers', async (c) => {
  c.header('cache-control', 'no-store')
  return c.json({ items: await subscribers(c.env.DB) })
})
