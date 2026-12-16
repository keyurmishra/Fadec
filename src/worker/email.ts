/*
  Email notifications (M9): the outbox and the sender.

  A route never talks to a provider. It writes a row to email_outbox, in the
  same batch as the change that causes it where it can, and the sender
  delivers queued rows after the response (waitUntil) and again from the cron
  trigger, so a slow or failing provider never slows or fails a request.

  The sender claims each row before sending, so two runs never send the same
  row. A failure is retried with growing gaps up to EMAIL_MAX_ATTEMPTS. The
  daily cap holds rows back until the 24-hour window has room. Password-link
  bodies are cleared the moment their row is finished.
*/
import {
  EMAIL_DEFAULT_DAILY_CAP,
  EMAIL_MAX_ATTEMPTS,
  type EmailKind,
  type EmailMode,
  type EmailOverviewDTO,
  type EmailStatus,
  type OutboxEmailDTO,
} from '../contracts/email'
import { newId } from './auth/crypto'
import type { Env } from './env'
import { execute, query, queryOne, type Db } from '../teacher/sql'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const iso = (ms: number) => new Date(ms).toISOString()

/** Gaps before attempt 2, 3, 4 and 5. */
const BACKOFF = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * 60 * MINUTE]
/** A row claimed this long ago by a sender that never finished goes back to the queue. */
const STALE_CLAIM = 10 * MINUTE
/** Most rows one run sends. The cron trigger picks up the rest five minutes later. */
const BATCH = 50

/* ------------------------------ settings ------------------------------- */

export type EmailSettings = { mode: EmailMode; from: string | null; dailyCap: number; apiKey: string | null }

export function emailSettings(env: Env): EmailSettings {
  const raw = (env.EMAIL_MODE ?? '').trim().toUpperCase()
  const mode: EmailMode = raw === 'LOG' || raw === 'RESEND' ? raw : 'OFF'
  const cap = Number(env.EMAIL_DAILY_CAP)
  return {
    mode,
    from: env.EMAIL_FROM?.trim() || null,
    dailyCap: Number.isInteger(cap) && cap > 0 ? cap : EMAIL_DEFAULT_DAILY_CAP,
    apiKey: env.RESEND_API_KEY?.trim() || null,
  }
}

/* ------------------------------- outbox -------------------------------- */

export type NewEmail = {
  kind: EmailKind
  /** One email per key, ever: the same event never emails the same person twice. */
  dedupeKey: string
  to: string
  userId: string | null
  subject: string
  body: string
  /** The body carries a secret (a password link). */
  sensitive?: boolean
  /** Not worth sending after this time. */
  expiresAt?: string | null
}

/** One outbox row. With email off it is kept as SKIPPED, and a secret body is not stored at all. */
export function emailStatement(db: Db, mode: EmailMode, email: NewEmail, now = Date.now()): D1PreparedStatement {
  const off = mode === 'OFF'
  return db
    .prepare(
      `INSERT OR IGNORE INTO email_outbox (id, kind, dedupe_key, to_email, to_user_id, subject, body, sensitive, status, next_attempt_at, expires_at, note, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?10)`,
    )
    .bind(
      newId('eml'),
      email.kind,
      email.dedupeKey,
      email.to,
      email.userId,
      email.subject,
      off && email.sensitive ? '' : email.body,
      email.sensitive ? 1 : 0,
      off ? 'SKIPPED' : 'QUEUED',
      iso(now),
      email.expiresAt ?? null,
      off ? 'Email is off in this environment.' : null,
    )
}

/* ------------------------------- sender -------------------------------- */

export type OutgoingEmail = { id: string; to: string; subject: string; text: string; html: string }

export type SendResult =
  | { ok: true; providerId: string | null }
  /** retry: try again later. permanent: never. quota: the provider's daily quota, wait for it. config: this environment is not set up. */
  | { ok: false; kind: 'retry' | 'permanent' | 'quota' | 'config'; error: string }

export type EmailSender = { send(email: OutgoingEmail): Promise<SendResult> }

/** LOG mode: the email goes to the Worker log and nowhere else. */
export const logSender: EmailSender = {
  async send(email) {
    console.log(`[email:log] To: ${email.to}\nSubject: ${email.subject}\n\n${email.text}\n[email:log] end`)
    return { ok: true, providerId: null }
  },
}

/**
 * Resend's HTTPS API. The outbox id is the idempotency key, so a retry after a
 * lost response cannot send twice (Resend keeps keys for 24 hours).
 */
export function resendSender(settings: Pick<EmailSettings, 'apiKey' | 'from'>, fetcher: typeof fetch = fetch): EmailSender {
  return {
    async send(email) {
      if (!settings.apiKey) return { ok: false, kind: 'config', error: 'RESEND_API_KEY is not set for this environment.' }
      if (!settings.from) return { ok: false, kind: 'config', error: 'EMAIL_FROM is not set for this environment.' }
      let res: Response
      try {
        res = await fetcher('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${settings.apiKey}`, 'content-type': 'application/json', 'idempotency-key': email.id },
          body: JSON.stringify({ from: settings.from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
        })
      } catch (error) {
        return { ok: false, kind: 'retry', error: `Could not reach Resend: ${String(error).slice(0, 200)}` }
      }
      const data = (await res.json().catch(() => null)) as { id?: string; name?: string; message?: string } | null
      if (res.ok) return { ok: true, providerId: data?.id ?? null }
      const detail = `Resend answered ${res.status}${data?.name ? ` (${data.name})` : ''}${data?.message ? `: ${data.message.slice(0, 200)}` : ''}`
      if (data?.name === 'daily_quota_exceeded') return { ok: false, kind: 'quota', error: detail }
      if (res.status === 401 || res.status === 403) return { ok: false, kind: 'config', error: detail }
      // 409 concurrent_idempotent_requests means the first try is still running: look again later.
      if (res.status === 429 || res.status >= 500 || data?.name === 'concurrent_idempotent_requests') return { ok: false, kind: 'retry', error: detail }
      return { ok: false, kind: 'permanent', error: detail }
    },
  }
}

export function senderFor(settings: EmailSettings): EmailSender | null {
  if (settings.mode === 'LOG') return logSender
  if (settings.mode === 'RESEND') return resendSender(settings)
  return null
}

type OutboxRow = {
  id: string
  kind: EmailKind
  to_email: string
  subject: string
  body: string
  sensitive: number
  status: EmailStatus
  attempts: number
  next_attempt_at: string
  expires_at: string | null
  note: string | null
  created_at: string
  sent_at: string | null
}

export type DeliveryResult = { sent: number; retrying: number; failed: number; skipped: number; held: number }

const nextUtcMidnight = (now: number) => {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

/** Finish a row: a secret body is cleared in the same statement. */
const finish = (db: Db, id: string, status: EmailStatus, fields: { note?: string | null; sentAt?: string | null; providerId?: string | null; attempts?: number }) =>
  db
    .prepare(
      `UPDATE email_outbox SET status = ?2, note = ?3, sent_at = COALESCE(?4, sent_at), provider_id = COALESCE(?5, provider_id), attempts = COALESCE(?6, attempts),
              claimed_at = NULL, body = CASE WHEN sensitive = 1 THEN '' ELSE body END
        WHERE id = ?1`,
    )
    .bind(id, status, fields.note ?? null, fields.sentAt ?? null, fields.providerId ?? null, fields.attempts ?? null)

/**
 * Send what is due. Safe to run from several places at once: each row is
 * claimed before it is sent. Returns what happened, for the admin screen and
 * the tests.
 */
export async function deliverOutbox(db: Db, settings: EmailSettings, sender: EmailSender | null = senderFor(settings), now = Date.now()): Promise<DeliveryResult> {
  const result: DeliveryResult = { sent: 0, retrying: 0, failed: 0, skipped: 0, held: 0 }
  const at = iso(now)

  // Rows a crashed run left claimed go back to the queue. Expired ones are skipped.
  await db.batch([
    db.prepare(`UPDATE email_outbox SET status = 'QUEUED', claimed_at = NULL WHERE status = 'SENDING' AND claimed_at < ?1`).bind(iso(now - STALE_CLAIM)),
    db
      .prepare(
        `UPDATE email_outbox SET status = 'SKIPPED', note = 'Expired before it could be sent.', body = CASE WHEN sensitive = 1 THEN '' ELSE body END
          WHERE status = 'QUEUED' AND expires_at IS NOT NULL AND expires_at <= ?1`,
      )
      .bind(at),
  ])

  if (settings.mode === 'OFF' || !sender) {
    result.skipped = await execute(
      db,
      `UPDATE email_outbox SET status = 'SKIPPED', note = 'Email is off in this environment.', body = CASE WHEN sensitive = 1 THEN '' ELSE body END WHERE status = 'QUEUED'`,
    )
    return result
  }

  const window = await queryOne<{ n: number; oldest: string | null }>(db, `SELECT COUNT(*) AS n, MIN(sent_at) AS oldest FROM email_outbox WHERE status = 'SENT' AND sent_at > ?1`, iso(now - DAY))
  let room = settings.dailyCap - (window?.n ?? 0)
  if (room <= 0) {
    const until = iso(window?.oldest ? Date.parse(window.oldest) + DAY : now + DAY)
    result.held = await execute(
      db,
      `UPDATE email_outbox SET next_attempt_at = ?2, note = ?3 WHERE status = 'QUEUED' AND next_attempt_at <= ?1`,
      at,
      until,
      `Daily limit of ${settings.dailyCap} reached. Waits until ${until}.`,
    )
    return result
  }

  // Password links and test emails go first: someone is waiting for them.
  const due = await query<OutboxRow>(
    db,
    `SELECT * FROM email_outbox WHERE status = 'QUEUED' AND next_attempt_at <= ?1
      ORDER BY CASE WHEN kind IN ('PASSWORD_LINK', 'TEST') THEN 0 ELSE 1 END, next_attempt_at, created_at LIMIT ?2`,
    at,
    Math.min(BATCH, room),
  )
  for (const row of due) {
    const claimed = await execute(db, `UPDATE email_outbox SET status = 'SENDING', claimed_at = ?2 WHERE id = ?1 AND status = 'QUEUED'`, row.id, at)
    if (!claimed) continue

    const outcome = await sender.send({ id: row.id, to: row.to_email, subject: row.subject, text: row.body, html: renderHtml(row.body) }).catch(
      (error): SendResult => ({ ok: false, kind: 'retry', error: String(error).slice(0, 200) }),
    )

    if (outcome.ok) {
      await finish(db, row.id, 'SENT', { sentAt: at, providerId: outcome.providerId, attempts: row.attempts + 1 }).run()
      result.sent++
      room--
      continue
    }
    if (outcome.kind === 'quota' || outcome.kind === 'config') {
      // Not the email's fault: no attempt is counted, and nothing else is tried this run.
      const until = outcome.kind === 'quota' ? nextUtcMidnight(now) : now + 15 * MINUTE
      await execute(db, `UPDATE email_outbox SET status = 'QUEUED', claimed_at = NULL, next_attempt_at = ?2, note = ?3 WHERE id = ?1`, row.id, iso(until), outcome.error)
      result.held++
      break
    }
    const attempts = row.attempts + 1
    if (outcome.kind === 'permanent' || attempts >= EMAIL_MAX_ATTEMPTS) {
      await finish(db, row.id, 'FAILED', { note: outcome.error, attempts }).run()
      result.failed++
    } else {
      await execute(
        db,
        `UPDATE email_outbox SET status = 'QUEUED', claimed_at = NULL, attempts = ?2, next_attempt_at = ?3, note = ?4 WHERE id = ?1`,
        row.id,
        attempts,
        iso(now + BACKOFF[attempts - 1]),
        outcome.error,
      )
      result.retrying++
    }
  }
  return result
}

/**
 * Deliver after the response has gone, when the runtime allows it. Outside a
 * Worker request (the tests) there is no execution context, and the cron
 * trigger picks the rows up instead.
 */
export function deliverSoon(c: { env: Env; executionCtx: { waitUntil(promise: Promise<unknown>): void } }) {
  let ctx: { waitUntil(promise: Promise<unknown>): void }
  try {
    ctx = c.executionCtx
  } catch {
    return
  }
  const settings = emailSettings(c.env)
  ctx.waitUntil(deliverOutbox(c.env.DB, settings).catch((error) => console.error('Email delivery failed:', error)))
}

/* ------------------------------ rendering ------------------------------ */

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * The plain-text body as simple HTML in the FADEC style: paragraphs, and
 * links made clickable. Everything is escaped: nothing in a body is markup.
 */
export function renderHtml(text: string): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) =>
      escapeHtml(p)
        .replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}" style="color:#b0761c">${url}</a>`)
        .replace(/\n/g, '<br>'),
    )
    .map((p) => `<p style="margin:0 0 16px">${p}</p>`)
    .join('')
  return `<!doctype html><html><body style="margin:0;background:#f6f3ec;color:#0f2137;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55">
<div style="max-width:560px;margin:0 auto;padding:32px 24px">
<div style="font-family:Georgia,serif;font-size:20px;letter-spacing:.04em;margin-bottom:24px">FADEC</div>
<div style="background:#ffffff;border:1px solid #e2dccf;border-radius:3px;padding:24px">${paragraphs}</div>
<p style="font-size:12px;color:#5b6573;margin-top:16px">Sent by the FADEC academy portal. Please do not reply to this email.</p>
</div></body></html>`
}

/* ------------------------------ admin view ----------------------------- */

const toDTO = (row: OutboxRow): OutboxEmailDTO => ({
  id: row.id,
  kind: row.kind,
  to: row.to_email,
  subject: row.subject,
  status: row.status,
  attempts: row.attempts,
  note: row.note,
  createdAt: row.created_at,
  sentAt: row.sent_at,
  nextAttemptAt: row.status === 'QUEUED' ? row.next_attempt_at : null,
  body: row.sensitive || !row.body ? null : row.body,
})

export async function emailOverview(db: Db, settings: EmailSettings, status: EmailStatus | null, now = Date.now()): Promise<EmailOverviewDTO> {
  const [rows, counts, sent] = await Promise.all([
    status
      ? query<OutboxRow>(db, `SELECT * FROM email_outbox WHERE status = ?1 ORDER BY created_at DESC LIMIT 100`, status)
      : query<OutboxRow>(db, `SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 100`),
    query<{ status: EmailStatus; n: number }>(db, `SELECT status, COUNT(*) AS n FROM email_outbox GROUP BY status`),
    queryOne<{ n: number }>(db, `SELECT COUNT(*) AS n FROM email_outbox WHERE status = 'SENT' AND sent_at > ?1`, iso(now - DAY)),
  ])
  const byStatus: Record<EmailStatus, number> = { QUEUED: 0, SENDING: 0, SENT: 0, FAILED: 0, SKIPPED: 0 }
  for (const c of counts) byStatus[c.status] = c.n
  return { mode: settings.mode, from: settings.from, dailyCap: settings.dailyCap, sentLast24h: sent?.n ?? 0, counts: byStatus, items: rows.map(toDTO) }
}

/** Put a failed or skipped email back in the queue. A cleared secret body cannot be sent again. */
export async function retryEmail(db: Db, id: string, now = Date.now()): Promise<'ok' | 'missing' | 'not-retryable' | 'cleared'> {
  const row = await queryOne<OutboxRow>(db, `SELECT * FROM email_outbox WHERE id = ?1`, id)
  if (!row) return 'missing'
  if (row.status !== 'FAILED' && row.status !== 'SKIPPED') return 'not-retryable'
  if (row.sensitive || !row.body) return 'cleared'
  await execute(db, `UPDATE email_outbox SET status = 'QUEUED', attempts = 0, next_attempt_at = ?2, note = NULL WHERE id = ?1 AND status IN ('FAILED', 'SKIPPED')`, id, iso(now))
  return 'ok'
}
