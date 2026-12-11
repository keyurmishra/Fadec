/*
  Server-side sessions, one row per signed-in browser.

  The browser holds a random 256-bit token in the HttpOnly `fadec_session`
  cookie, and D1 holds only its SHA-256. Every request looks the session up, so
  signing out, suspending an account or changing a password ends a session at
  once, on every device, with no signing secret to manage or rotate.

  A session ends 12 hours after sign-in, or after 2 hours without a request.
  `last_seen_at` is written at most every 5 minutes, so an active user does not
  cost a D1 write per request.
*/
import type { SessionDeviceDTO, WorkspaceRole } from '../../contracts/auth'
import { execute, query, queryOne, type Db } from '../../teacher/sql'
import { newId, randomToken, sha256Hex } from './crypto'

export const SESSION_COOKIE = 'fadec_session'
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000
const TOUCH_EVERY_MS = 5 * 60 * 1000

/** Session tokens are base64url of 32 bytes: anything else is not ours and is not looked up. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/

export type SessionRow = {
  id: string
  user_id: string
  active_workspace: WorkspaceRole
  device_label: string
  created_at: string
  last_seen_at: string
  expires_at: string
}

const iso = (ms: number) => new Date(ms).toISOString()

export async function createSession(db: Db, userId: string, workspace: WorkspaceRole, deviceLabel: string, now = Date.now()) {
  const token = randomToken()
  const id = newId('ses')
  const expiresAt = now + SESSION_TTL_MS
  const label = deviceLabel.slice(0, 120)
  await execute(
    db,
    `INSERT INTO sessions (id, token_hash, user_id, active_workspace, device_label, created_at, last_seen_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)`,
    id,
    await sha256Hex(token),
    userId,
    workspace,
    label,
    iso(now),
    iso(expiresAt),
  )
  const row: SessionRow = { id, user_id: userId, active_workspace: workspace, device_label: label, created_at: iso(now), last_seen_at: iso(now), expires_at: iso(expiresAt) }
  return { token, row }
}

/** The live session the token names, or null for anything unknown, revoked, expired or idle too long. */
export async function findSession(db: Db, token: string, now = Date.now()): Promise<SessionRow | null> {
  if (!TOKEN_SHAPE.test(token)) return null
  const row = await queryOne<SessionRow>(
    db,
    `SELECT id, user_id, active_workspace, device_label, created_at, last_seen_at, expires_at
       FROM sessions WHERE token_hash = ?1 AND revoked_at IS NULL AND expires_at > ?2 AND last_seen_at > ?3`,
    await sha256Hex(token),
    iso(now),
    iso(now - SESSION_IDLE_MS),
  )
  if (row && Date.parse(row.last_seen_at) < now - TOUCH_EVERY_MS) {
    await execute(db, `UPDATE sessions SET last_seen_at = ?2 WHERE id = ?1`, row.id, iso(now))
    row.last_seen_at = iso(now)
  }
  return row
}

export async function setWorkspace(db: Db, sessionId: string, workspace: WorkspaceRole): Promise<void> {
  await execute(db, `UPDATE sessions SET active_workspace = ?2 WHERE id = ?1`, sessionId, workspace)
}

/** End one session of this user. Another user's session id changes nothing and reports false. */
export async function revokeSession(db: Db, userId: string, sessionId: string, now = Date.now()): Promise<boolean> {
  return (await execute(db, `UPDATE sessions SET revoked_at = ?3 WHERE id = ?1 AND user_id = ?2 AND revoked_at IS NULL`, sessionId, userId, iso(now))) > 0
}

/** End every session of a user, except one when `keep` is given. Returns how many ended. */
export async function revokeAllSessions(db: Db, userId: string, keep: string | null = null, now = Date.now()): Promise<number> {
  return execute(
    db,
    `UPDATE sessions SET revoked_at = ?3 WHERE user_id = ?1 AND revoked_at IS NULL AND (?2 IS NULL OR id <> ?2)`,
    userId,
    keep,
    iso(now),
  )
}

/** The statement that ends every session of a user, for batching with the change that requires it. */
export const revokeAllStatement = (db: Db, userId: string, now = Date.now()) =>
  db.prepare(`UPDATE sessions SET revoked_at = ?2 WHERE user_id = ?1 AND revoked_at IS NULL`).bind(userId, iso(now))

export async function liveSessions(db: Db, userId: string, currentId: string, now = Date.now()): Promise<SessionDeviceDTO[]> {
  const rows = await query<SessionRow>(
    db,
    `SELECT id, user_id, active_workspace, device_label, created_at, last_seen_at, expires_at
       FROM sessions WHERE user_id = ?1 AND revoked_at IS NULL AND expires_at > ?2 AND last_seen_at > ?3
      ORDER BY last_seen_at DESC`,
    userId,
    iso(now),
    iso(now - SESSION_IDLE_MS),
  )
  return rows.map((row) => ({
    id: row.id,
    deviceLabel: row.device_label || 'Unknown device',
    lastActiveAt: row.last_seen_at,
    createdAt: row.created_at,
    isCurrent: row.id === currentId,
  }))
}

/** "Firefox on Windows", from the User-Agent. Only for the user's own session list; never used for decisions. */
export function deviceLabel(userAgent: string | undefined): string {
  if (!userAgent) return 'Unknown device'
  const ua = userAgent
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser'
  const system = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad/.test(ua)
      ? 'iOS'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'an unknown system'
  return `${browser} on ${system}`
}

/** `Secure` is added only on https, so the cookie still works on loopback development. */
export function sessionCookieHeader(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure ? '; Secure' : ''}`
}

export const clearedSessionCookie = (secure: boolean) => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`

/** The named cookie's value from a Cookie header, or null. */
export function cookieValue(header: string | null, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=') || null
  }
  return null
}
