/*
  /api/auth: signing in and out, the session, workspaces, a user's own
  sessions and password, and the one-time password links.

  Sign-in answers one sentence for a wrong email and a wrong password, and an
  unknown email costs the same hashing work as a known one. Only someone who
  has just proved the password learns that the account is suspended.
*/
import { Hono } from 'hono'

import type { WorkspaceRole } from '../../contracts/auth'
import { validateLogin } from '../../shared/validation'
import { execute } from '../../teacher/sql'
import type { Env } from '../env'
import { apiError, badJson, invalid } from '../errors'
import { readBody, secureRequest, str } from '../http'
import { findPasswordLink, normaliseEmail, passwordLinkStatements, profilesOf, rolesOf, usePasswordLink, userByEmail, workspacesFor } from './accounts'
import { callerFrom, sessionDTO } from './identity'
import { hashPassword, needsRehash, passwordProblem, TIMING_DECOY_HASH, verifyPassword } from './passwords'
import { clear, clientIp, LINK_IP, record, RESET_EMAIL, RESET_IP, retryAfter, SIGNIN_EMAIL, SIGNIN_IP } from './rate-limit'
import type { AuthOptionsDTO, EmailPreferencesDTO } from '../../contracts/email'
import { isEmail } from '../../shared/validation'
import { deliverSoon, emailSettings } from '../email'
import { passwordLinkEmail, preferencesOf, savePreferences } from '../notifications'
import {
  clearedSessionCookie,
  createSession,
  deviceLabel,
  liveSessions,
  revokeAllSessions,
  revokeSession,
  sessionCookieHeader,
  setWorkspace,
} from './sessions'

export const auth = new Hono<{ Bindings: Env }>()

const WORKSPACES: WorkspaceRole[] = ['ACADEMY_ADMIN', 'TEACHER', 'STUDENT']

const noSession = () => apiError(401, 'Sign in to continue.')
const tooMany = (seconds: number, what = 'sign-in attempts') => {
  const res = apiError(429, `Too many ${what}. Try again in ${Math.ceil(seconds / 60)} minute${seconds > 60 ? 's' : ''}.`)
  res.headers.set('retry-after', String(seconds))
  return res
}
const deadLink = () => apiError(404, 'This link is not valid any more. Ask the academy office for a new one.')
const iso = (ms: number) => new Date(ms).toISOString()

auth.post('/signin', async (c) => {
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const errors = validateLogin(body)
  if (Object.keys(errors).length) return invalid(errors)

  const db = c.env.DB
  const email = normaliseEmail(String(body.email))
  const password = String(body.password)
  const ip = clientIp((name) => c.req.header(name))

  const wait = Math.max(await retryAfter(db, SIGNIN_IP, ip), await retryAfter(db, SIGNIN_EMAIL, email))
  if (wait) return tooMany(wait)

  const user = await userByEmail(db, email)
  // Always hash once, so an unknown email takes as long as a wrong password.
  const matches = (await verifyPassword(password, user?.password_hash ?? TIMING_DECOY_HASH)) && Boolean(user?.password_hash)
  if (!user || !matches) {
    await record(db, SIGNIN_IP, ip)
    await record(db, SIGNIN_EMAIL, email)
    return apiError(401, 'That email and password do not match an account.')
  }
  if (user.status !== 'ACTIVE') return apiError(403, 'This account is suspended. Contact the academy office.')

  const [roles, profiles] = await Promise.all([rolesOf(db, user.id), profilesOf(db, user.id)])
  const workspaces = workspacesFor(roles, profiles)
  if (!workspaces.length) return apiError(403, 'This account has no access yet. Contact the academy office.')

  const wanted = str(body.workspace) as WorkspaceRole
  const workspace = workspaces.includes(wanted) ? wanted : workspaces[0]
  const now = Date.now()
  if (needsRehash(user.password_hash!)) {
    await execute(db, `UPDATE users SET password_hash = ?2 WHERE id = ?1`, user.id, await hashPassword(password))
  }
  await clear(db, SIGNIN_EMAIL, email)
  await execute(db, `UPDATE users SET last_sign_in_at = ?2 WHERE id = ?1`, user.id, iso(now))
  const session = await createSession(db, user.id, workspace, deviceLabel(c.req.header('user-agent')), now)

  c.header('set-cookie', sessionCookieHeader(session.token, secureRequest(c)))
  c.header('cache-control', 'no-store')
  return c.json(sessionDTO({ session: session.row, user: { ...user, last_sign_in_at: iso(now) }, roles, profiles, workspaces }))
})

auth.post('/signout', async (c) => {
  const caller = await callerFrom(c)
  if (caller) await revokeSession(c.env.DB, caller.user.id, caller.session.id)
  c.header('set-cookie', clearedSessionCookie(secureRequest(c)))
  c.header('cache-control', 'no-store')
  return c.json({ ok: true })
})

auth.get('/session', async (c) => {
  const caller = await callerFrom(c)
  if (!caller) return noSession()
  c.header('cache-control', 'no-store')
  return c.json(sessionDTO(caller))
})

auth.post('/workspace', async (c) => {
  const caller = await callerFrom(c)
  if (!caller) return noSession()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const workspace = str(body.workspace) as WorkspaceRole
  if (!WORKSPACES.includes(workspace) || !caller.workspaces.includes(workspace)) {
    return invalid({ workspace: 'Choose a workspace this account can open.' })
  }
  await setWorkspace(c.env.DB, caller.session.id, workspace)
  return c.json(sessionDTO({ ...caller, session: { ...caller.session, active_workspace: workspace } }))
})

auth.get('/sessions', async (c) => {
  const caller = await callerFrom(c)
  if (!caller) return noSession()
  c.header('cache-control', 'no-store')
  return c.json({ items: await liveSessions(c.env.DB, caller.user.id, caller.session.id) })
})

/** Sign out everywhere else. */
auth.post('/sessions/revoke-others', async (c) => {
  const caller = await callerFrom(c)
  if (!caller) return noSession()
  return c.json({ ended: await revokeAllSessions(c.env.DB, caller.user.id, caller.session.id) })
})

auth.delete('/sessions/:sessionId', async (c) => {
  const caller = await callerFrom(c)
  if (!caller) return noSession()
  const id = c.req.param('sessionId')
  // Another person's session id, or one already ended, is simply not found.
  if (!(await revokeSession(c.env.DB, caller.user.id, id))) return apiError(404, 'That session could not be found.')
  if (id === caller.session.id) c.header('set-cookie', clearedSessionCookie(secureRequest(c)))
  return c.json({ ok: true })
})

/** A signed-in user changes their own password. Their other sessions end. */
auth.post('/password', async (c) => {
  const caller = await callerFrom(c)
  if (!caller) return noSession()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const db = c.env.DB
  const email = caller.user.email

  const wait = await retryAfter(db, SIGNIN_EMAIL, email)
  if (wait) return tooMany(wait, 'password attempts')

  const current = typeof body.currentPassword === 'string' ? body.currentPassword : ''
  if (!current) return invalid({ currentPassword: 'Enter your current password.' })
  const problem = passwordProblem(body.newPassword, email)
  if (problem) return invalid({ newPassword: problem })

  if (!caller.user.password_hash || !(await verifyPassword(current, caller.user.password_hash))) {
    await record(db, SIGNIN_EMAIL, email)
    return invalid({ currentPassword: 'That is not your current password.' })
  }
  const now = Date.now()
  await execute(db, `UPDATE users SET password_hash = ?2, password_changed_at = ?3, updated_at = ?3 WHERE id = ?1`, caller.user.id, await hashPassword(String(body.newPassword)), iso(now))
  await revokeAllSessions(db, caller.user.id, caller.session.id, now)
  return c.json({ ok: true })
})

/*
  One-time links. The page reads the token from the URL fragment and posts it,
  so it never appears in a URL the server sees. Both routes are rate-limited
  per IP, and a bad token is counted, so tokens cannot be guessed at speed.
*/
async function linkFromBody(c: { env: Env; req: { header: (n: string) => string | undefined } }, body: Record<string, unknown>) {
  const ip = clientIp((name) => c.req.header(name))
  const wait = await retryAfter(c.env.DB, LINK_IP, ip)
  if (wait) return { response: tooMany(wait, 'attempts with this link') }
  const link = await findPasswordLink(c.env.DB, str(body.token))
  if (!link) {
    await record(c.env.DB, LINK_IP, ip)
    return { response: deadLink() }
  }
  return { link }
}

auth.post('/password-link/check', async (c) => {
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const found = await linkFromBody(c, body)
  if (!found.link) return found.response
  c.header('cache-control', 'no-store')
  return c.json({ email: found.link.email, name: found.link.name, purpose: found.link.purpose, expiresAt: found.link.expires_at })
})

auth.post('/password-link', async (c) => {
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const found = await linkFromBody(c, body)
  if (!found.link) return found.response
  const problem = passwordProblem(body.password, found.link.email)
  if (problem) return invalid({ password: problem })
  if (!(await usePasswordLink(c.env.DB, found.link, await hashPassword(String(body.password))))) return deadLink()
  return c.json({ ok: true, email: found.link.email })
})


/* ------------------------------ email (M9) ------------------------------ */

/** What the sign-in page may offer. Self-service reset needs working email. */
auth.get('/options', (c) => c.json({ emailReset: emailSettings(c.env).mode !== 'OFF' } satisfies AuthOptionsDTO))

/*
  "Email me a reset link". The answer is the same whether or not the email has
  an account, so it cannot be used to find out who studies here. Limited per IP
  and per email, counted on every request. An account without a password yet
  gets a set-up link instead. A new link retires any earlier unused one.
*/
auth.post('/password-reset', async (c) => {
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const db = c.env.DB
  const settings = emailSettings(c.env)
  if (settings.mode === 'OFF') return apiError(409, 'Email is not set up here yet. Ask the academy office for a link.')
  const email = normaliseEmail(str(body.email))
  if (!isEmail(email)) return invalid({ email: 'Enter a valid email address.' })

  const ip = clientIp((name) => c.req.header(name))
  const wait = Math.max(await retryAfter(db, RESET_IP, ip), await retryAfter(db, RESET_EMAIL, email))
  if (wait) return tooMany(wait, 'reset requests')
  await record(db, RESET_IP, ip)
  await record(db, RESET_EMAIL, email)

  const user = await userByEmail(db, email)
  if (user && user.status === 'ACTIVE') {
    const now = Date.now()
    const link = await passwordLinkStatements(db, user.id, user.password_hash ? 'RESET' : 'SET_UP', null, new URL(c.req.url).origin, now)
    await db.batch([...link.statements, passwordLinkEmail(db, settings.mode, user, link.link, link.id, now)])
    deliverSoon(c)
  }
  return c.json({ ok: true })
})

auth.get('/email-preferences', async (c) => {
  const caller = await callerFrom(c)
  if (!caller) return noSession()
  c.header('cache-control', 'no-store')
  return c.json(await preferencesOf(c.env.DB, caller.user.id))
})

auth.put('/email-preferences', async (c) => {
  const caller = await callerFrom(c)
  if (!caller) return noSession()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  if (typeof body.announcements !== 'boolean' || typeof body.marks !== 'boolean') {
    return invalid({ announcements: 'Choose on or off for each kind of email.' })
  }
  const prefs: EmailPreferencesDTO = { announcements: body.announcements, marks: body.marks }
  return c.json(await savePreferences(c.env.DB, caller.user.id, prefs))
})
