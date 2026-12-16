/*
  /api/admin: account administration for holders of the ACADEMY_ADMIN role.

  No session answers 401. A signed-in caller without the admin role gets 404,
  the same answer as a route that does not exist, so the admin surface is not
  advertised to students and teachers.

  Every change is written in one batch with its audit row, so the log cannot
  miss an action that happened or record one that did not.
*/
import { Hono } from 'hono'

import type { AssignableRole, StudentProfileInputDTO, TeacherProfileInputDTO } from '../../contracts/auth'
import { isEmail, type FieldErrors } from '../../shared/validation'
import type { Env } from '../env'
import { apiError, apiNotFound, badJson, invalid } from '../errors'
import { readBody, str } from '../http'
import {
  accountById,
  adminActions,
  auditStatement,
  createAccount,
  listAccounts,
  normaliseEmail,
  linkEmail,
  passwordLinkStatements,
  profileStatements,
  ROLES,
  roleStatements,
  userByEmail,
  userById,
} from './accounts'
import { admissionsAdmin } from '../admissions-routes'
import { enrolmentAdmin } from '../enrolment-routes'
import { attendanceAdmin } from '../attendance-routes'
import { announcementAdmin } from '../announcement-routes'
import { fileAdmin } from '../file-routes'
import { emailAdmin } from '../email-routes'
import { quizAdmin } from '../quiz-routes'
import { deliverSoon, emailSettings } from '../email'
import { passwordLinkEmail } from '../notifications'
import { adminFrom, callerFrom, type Caller } from './identity'
import { revokeAllStatement } from './sessions'

type Vars = { admin: Caller }

export const admin = new Hono<{ Bindings: Env; Variables: Vars }>()

admin.use('*', async (c, next) => {
  if (!(await callerFrom(c))) return apiError(401, 'Sign in to continue.')
  const caller = await adminFrom(c)
  if (!caller) return apiNotFound()
  c.set('admin', caller)
  await next()
})

const iso = (ms: number) => new Date(ms).toISOString()
const origin = (url: string) => new URL(url).origin

function rolesFrom(value: unknown): AssignableRole[] | null {
  if (!Array.isArray(value)) return null
  const wanted = new Set(value)
  if ([...wanted].some((r) => !ROLES.includes(r as AssignableRole))) return null
  return ROLES.filter((r) => wanted.has(r))
}

const profileInput = (body: Record<string, unknown>) => ({
  teacher: body.teacher && typeof body.teacher === 'object' ? (body.teacher as TeacherProfileInputDTO) : undefined,
  student: body.student && typeof body.student === 'object' ? (body.student as StudentProfileInputDTO) : undefined,
})

const describeRoles = (roles: AssignableRole[]) => (roles.length ? roles.join(', ') : 'no roles')

// Applications, RSVPs and newsletter sign-ups, behind the same admin check.
admin.route('/', admissionsAdmin)
// Courses and enrolment, likewise.
admin.route('/', enrolmentAdmin)
// Attendance registers and progress figures, likewise.
admin.route('/', attendanceAdmin)
// Announcements and academy notices, likewise.
admin.route('/', announcementAdmin)
// Stored files: storage figures, downloads and purging, likewise.
admin.route('/', fileAdmin)
// The email outbox: what was sent, retries and a test email, likewise.
admin.route('/', emailAdmin)
// Results tables for any course (M10), likewise.
admin.route('/', quizAdmin)

admin.get('/accounts', async (c) => {
  c.header('cache-control', 'no-store')
  return c.json({ items: await listAccounts(c.env.DB) })
})

admin.get('/actions', async (c) => {
  c.header('cache-control', 'no-store')
  return c.json({ items: await adminActions(c.env.DB) })
})

admin.post('/accounts', async (c) => {
  const actor = c.get('admin')
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const db = c.env.DB

  const errors: FieldErrors = {}
  const email = normaliseEmail(str(body.email))
  const name = str(body.name)
  const roles = rolesFrom(body.roles)
  if (!isEmail(email)) errors.email = 'Enter a valid email address.'
  else if (await userByEmail(db, email)) errors.email = 'An account with this email already exists.'
  if (!name) errors.name = 'Enter the person’s name.'
  else if (name.length > 80) errors.name = 'Use at most 80 characters.'
  if (!roles || roles.length === 0) errors.roles = 'Choose at least one role.'
  if (Object.keys(errors).length) return invalid(errors)

  const mode = emailSettings(c.env).mode
  const created = await createAccount(db, actor.user.id, { email, name, roles: roles!, ...profileInput(body) }, origin(c.req.url), undefined, Date.now(), mode)
  if (!created.ok) return invalid(Object.fromEntries(created.problems.map((p) => [p.field, p.message])))
  deliverSoon(c)
  return c.json({ account: created.account, link: created.link, email: created.email }, 201)
})

admin.patch('/accounts/:userId', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const target = await userById(db, c.req.param('userId'))
  if (!target) return apiError(404, 'That account could not be found.')
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const self = target.id === actor.user.id

  const errors: FieldErrors = {}
  const name = body.name === undefined ? undefined : str(body.name)
  if (name !== undefined && (!name || name.length > 80)) errors.name = name ? 'Use at most 80 characters.' : 'Enter the person’s name.'
  const status = body.status === undefined ? undefined : str(body.status)
  if (status !== undefined && status !== 'ACTIVE' && status !== 'SUSPENDED') errors.status = 'Choose active or suspended.'
  if (status === 'SUSPENDED' && self) errors.status = 'You cannot suspend your own account.'
  const roles = body.roles === undefined ? undefined : rolesFrom(body.roles)
  if (roles === null) errors.roles = 'Choose roles from Admin, Teacher and Student.'
  if (roles && self && !roles.includes('ACADEMY_ADMIN')) errors.roles = 'You cannot remove your own admin role.'
  if (Object.keys(errors).length) return invalid(errors)

  const now = Date.now()
  const statements: D1PreparedStatement[] = []
  let at = now

  if (name !== undefined && name !== target.name) {
    statements.push(db.prepare(`UPDATE users SET name = ?2, updated_at = ?3 WHERE id = ?1`).bind(target.id, name, iso(now)))
    statements.push(auditStatement(db, actor.user.id, 'ACCOUNT_UPDATED', target.id, `Name: ${target.name} → ${name}`, at++))
  }
  if (roles) {
    const profiles = await profileStatements(db, target, roles, profileInput(body), now)
    if (profiles.problems.length) return invalid(Object.fromEntries(profiles.problems.map((p) => [p.field, p.message])))
    statements.push(...profiles.statements, ...roleStatements(db, target.id, roles, actor.user.id, now))
    statements.push(auditStatement(db, actor.user.id, 'ROLES_CHANGED', target.id, `Roles: ${describeRoles(roles)}`, at++))
  }
  if (status && status !== target.status) {
    statements.push(db.prepare(`UPDATE users SET status = ?2, updated_at = ?3 WHERE id = ?1`).bind(target.id, status, iso(now)))
    if (status === 'SUSPENDED') statements.push(revokeAllStatement(db, target.id, now))
    statements.push(auditStatement(db, actor.user.id, status === 'SUSPENDED' ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_REACTIVATED', target.id, '', at++))
  }
  if (statements.length) await db.batch(statements)
  return c.json(await accountById(db, target.id))
})

/** A new set-up link (no password yet) or reset link. Any earlier unused link stops working. */
admin.post('/accounts/:userId/password-link', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const target = await userById(db, c.req.param('userId'))
  if (!target) return apiError(404, 'That account could not be found.')
  if (target.status !== 'ACTIVE') return apiError(409, 'Reactivate this account before creating a link.')
  const purpose = target.password_hash ? 'RESET' : 'SET_UP'
  const now = Date.now()
  const mode = emailSettings(c.env).mode
  const link = await passwordLinkStatements(db, target.id, purpose, actor.user.id, origin(c.req.url), now)
  await db.batch([
    ...link.statements,
    auditStatement(db, actor.user.id, 'PASSWORD_LINK_CREATED', target.id, purpose === 'RESET' ? 'Reset link' : 'Set-up link', now),
    passwordLinkEmail(db, mode, target, link.link, link.id, now),
  ])
  deliverSoon(c)
  return c.json({ link: link.link, email: linkEmail(mode, target.email) })
})

admin.post('/accounts/:userId/revoke-sessions', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const target = await userById(db, c.req.param('userId'))
  if (!target) return apiError(404, 'That account could not be found.')
  const now = Date.now()
  const [revoked] = await db.batch([revokeAllStatement(db, target.id, now), auditStatement(db, actor.user.id, 'SESSIONS_REVOKED', target.id, '', now)])
  return c.json({ ended: revoked.meta.changes ?? 0 })
})
