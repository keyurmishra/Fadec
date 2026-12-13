/*
  Fixed-window rate limits kept in D1 (rate_limit_events), so every isolate and
  every Worker instance sees the same counts. No extra service is involved.

  Each limit counts events of one kind for one key (an email or an IP address)
  over the last `windowMs`. Events older than a day are swept whenever a new
  one is written, so the table stays small.
*/
import { execute, queryOne, type Db } from '../../teacher/sql'

export type Limit = { kind: string; max: number; windowMs: number }

const WINDOW = 15 * 60 * 1000

/** Failed sign-ins for one email. */
export const SIGNIN_EMAIL: Limit = { kind: 'signin-email', max: 5, windowMs: WINDOW }
/** Failed sign-ins from one IP address, across all emails. */
export const SIGNIN_IP: Limit = { kind: 'signin-ip', max: 20, windowMs: WINDOW }
/** Attempts to use or inspect a password link from one IP address. */
export const LINK_IP: Limit = { kind: 'link-ip', max: 20, windowMs: WINDOW }
/** "Email me a reset link" requests from one IP address. */
export const RESET_IP: Limit = { kind: 'reset-ip', max: 5, windowMs: WINDOW }
/** "Email me a reset link" requests for one email, whoever asks: at most three an hour. */
export const RESET_EMAIL: Limit = { kind: 'reset-email', max: 3, windowMs: 60 * 60 * 1000 }
/** Public form submissions (applications, RSVPs, subscriptions) from one IP address. */
export const FORM_IP: Limit = { kind: 'form-ip', max: 10, windowMs: WINDOW }

const DAY = 24 * 60 * 60 * 1000
const iso = (ms: number) => new Date(ms).toISOString()

/** Seconds until the oldest counted event leaves the window, or 0 when under the limit. */
export async function retryAfter(db: Db, limit: Limit, key: string, now = Date.now()): Promise<number> {
  const row = await queryOne<{ n: number; oldest: string | null }>(
    db,
    `SELECT COUNT(*) AS n, MIN(at) AS oldest FROM rate_limit_events WHERE kind = ?1 AND key = ?2 AND at > ?3`,
    limit.kind,
    key,
    iso(now - limit.windowMs),
  )
  if (!row || row.n < limit.max || !row.oldest) return 0
  return Math.max(1, Math.ceil((Date.parse(row.oldest) + limit.windowMs - now) / 1000))
}

export async function record(db: Db, limit: Limit, key: string, now = Date.now()): Promise<void> {
  await db.batch([
    db.prepare(`INSERT INTO rate_limit_events (kind, key, at) VALUES (?1, ?2, ?3)`).bind(limit.kind, key, iso(now)),
    db.prepare(`DELETE FROM rate_limit_events WHERE at < ?1`).bind(iso(now - DAY)),
  ])
}

/** Forget the counted events for a key, e.g. an email's failures after it signs in. */
export async function clear(db: Db, limit: Limit, key: string): Promise<void> {
  await execute(db, `DELETE FROM rate_limit_events WHERE kind = ?1 AND key = ?2`, limit.kind, key)
}

/** The caller's IP as Cloudflare reports it. Local development and tests have none and share one bucket. */
export const clientIp = (header: (name: string) => string | undefined) => header('cf-connecting-ip') ?? 'local'
