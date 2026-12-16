/*
  Email notifications (M9).

  Every email starts as a row in the outbox, written by the route that causes
  it. A sender delivers queued rows through the environment's mode:
  - LOG: nothing leaves the machine. The email is printed to the Worker log
    and marked sent. Local development and tests.
  - RESEND: delivered through Resend's HTTPS API.
  - OFF: rows are kept and marked skipped, so nothing is lost silently.

  Password-link emails carry a secret. Their body is cleared as soon as the
  row is sent, skipped or given up on, and it is never returned by the API.
*/
import type { Id, IsoDateTime } from './common'

export const EMAIL_MODES = ['LOG', 'RESEND', 'OFF'] as const
export type EmailMode = (typeof EMAIL_MODES)[number]

export const EMAIL_KINDS = ['PASSWORD_LINK', 'ANNOUNCEMENT', 'MARK_RETURNED', 'QUIZ_RESULT', 'APPLICATION_DECISION', 'TEST'] as const
export type EmailKind = (typeof EMAIL_KINDS)[number]

/** QUEUED waits to send (or to retry), SENDING is claimed by a sender. */
export type EmailStatus = 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED'

/** Attempts before a row is given up on as FAILED. */
export const EMAIL_MAX_ATTEMPTS = 5
/** Resend's free tier allows 100 a day. Override with EMAIL_DAILY_CAP. */
export const EMAIL_DEFAULT_DAILY_CAP = 100

export type OutboxEmailDTO = {
  id: Id
  kind: EmailKind
  to: string
  subject: string
  status: EmailStatus
  attempts: number
  /** Why the last attempt failed, or why it was skipped or is waiting. */
  note: string | null
  createdAt: IsoDateTime
  sentAt: IsoDateTime | null
  nextAttemptAt: IsoDateTime | null
  /** Null for password-link emails and once a body has been cleared. */
  body: string | null
}

export type EmailOverviewDTO = {
  mode: EmailMode
  /** The From address, or null when none is set. */
  from: string | null
  dailyCap: number
  /** Sent in the last 24 hours. */
  sentLast24h: number
  counts: Record<EmailStatus, number>
  items: OutboxEmailDTO[]
}

/** What a user chose to receive. Password links and application decisions always send. */
export type EmailPreferencesDTO = {
  announcements: boolean
  marks: boolean
}

/** Returned beside a password link: whether it was also emailed. */
export type LinkEmailDTO = { status: 'QUEUED' | 'NOT_SENT'; to: string }

/** Public: whether the sign-in page may offer "email me a reset link". */
export type AuthOptionsDTO = { emailReset: boolean }
