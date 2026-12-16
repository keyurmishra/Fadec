/*
  Admissions storage (M3): applications from the Apply form and their review
  history, open-day RSVPs and newsletter sign-ups.

  The public routes validate with the same rules the browser uses
  (src/shared/validation.ts), then add the checks only the server can make
  against today's date: an intake that has already started is refused, and one
  past its application deadline is accepted but marked late, because the site
  tells applicants that late applications are considered while seats remain.
*/
import type {
  ApplicationDTO,
  ApplicationEventDTO,
  ApplicationEventKind,
  ApplicationListDTO,
  ApplicationStatus,
  ApplicationSummaryDTO,
  EventRegistrationsDTO,
  RsvpDTO,
} from '../contracts/admissions'
import { APPLICATION_STATUSES } from '../contracts/admissions'
import { EVENTS, PROGRAMMES, type Cohort, type Programme } from '../content'
import { validateApplication, validateEmailOnly, validateRsvp, type FieldErrors } from '../shared/validation'
import { query, queryOne, type Db } from '../teacher/sql'
import { newId } from './auth/crypto'

const iso = (ms: number) => new Date(ms).toISOString()
const today = (now: number) => iso(now).slice(0, 10)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/* --------------------------- references ---------------------------------- */

// No 0/O or 1/I, so a reference read out over the phone is not misheard.
const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** A readable random reference such as APP-26-4F9K2Q: prefix, year, six characters. */
export function newReference(prefix: string, now = Date.now()): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  const tail = [...bytes].map((b) => REF_ALPHABET[b % REF_ALPHABET.length]).join('')
  return `${prefix}-${today(now).slice(2, 4)}-${tail}`
}

/* --------------------------- intakes ------------------------------------- */

export type Intake = { programme: Programme; cohort: Cohort }

export function findIntake(programme: string, cohort: string): Intake | null {
  const p = PROGRAMMES.find((x) => x.slug === programme)
  const c = p?.cohorts.find((x) => x.id === cohort)
  return p && c ? { programme: p, cohort: c } : null
}

/** Letters used in student numbers for each course, e.g. PPL-27-00031. */
const STUDENT_PREFIX: Record<string, string> = {
  'ppl-private-pilot-licence': 'PPL',
  'cpl-commercial-pilot-licence': 'CPL',
  'atpl-ground-school': 'ATPL',
  'instrument-rating': 'IR',
  'mcc-joc': 'MCC',
  'a320-type-rating-ground-school': 'TR',
  'radiotelephony-aviation-english': 'RTF',
  'human-factors-crm': 'HF',
}

export const studentPrefix = (programme: string) => STUDENT_PREFIX[programme] ?? 'STU'

/* --------------------------- public forms -------------------------------- */

type Submitted = { ok: true; ref: string } | { ok: false; errors: FieldErrors }

export async function submitApplication(db: Db, body: Record<string, unknown>, now = Date.now()): Promise<Submitted> {
  const errors = validateApplication(body)
  const intake = findIntake(text(body.programme, 80), text(body.cohort, 40))
  if (intake && !errors.cohort && intake.cohort.start <= today(now)) errors.cohort = 'This intake has already started. Choose a later one.'
  if (Object.keys(errors).length) return { ok: false, errors }

  const { programme, cohort } = intake!
  const id = newId('app')
  const ref = newReference('APP', now)
  const late = cohort.deadline < today(now) ? 1 : 0
  await db.batch([
    db
      .prepare(
        `INSERT INTO applications (id, ref, programme, cohort, first_name, last_name, email, phone, country, dob, medical_class, licence_held,
           logged_hours, experience, statement, funding, status, late, submitted_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, 'PENDING', ?17, ?18, ?18)`,
      )
      .bind(
        id,
        ref,
        programme.slug,
        cohort.id,
        text(body.firstName, 60),
        text(body.lastName, 60),
        text(body.email, 254).toLowerCase(),
        text(body.phone, 40),
        text(body.country, 60),
        text(body.dob, 10),
        text(body.medicalClass, 20),
        text(body.licenceHeld, 20),
        Number(text(body.loggedHours, 5)),
        text(body.experience, 1500),
        text(body.statement, 2500),
        text(body.funding, 20),
        late,
        iso(now),
      ),
    eventStatement(db, id, null, 'SUBMITTED', null, 'PENDING', late ? 'Submitted after the intake’s application deadline.' : '', now),
  ])
  return { ok: true, ref }
}

export async function saveRsvp(db: Db, body: Record<string, unknown>, now = Date.now()): Promise<Submitted> {
  const errors = validateRsvp(body)
  const ev = EVENTS.find((x) => x.id === text(body.event, 60))
  if (ev && !errors.event && ev.date < today(now)) errors.event = 'This event has already taken place.'
  if (Object.keys(errors).length) return { ok: false, errors }

  const email = text(body.email, 254).toLowerCase()
  // Registering twice for the same event keeps the first place and its reference.
  await db
    .prepare(`INSERT OR IGNORE INTO event_rsvps (id, ref, event_id, name, email, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
    .bind(newId('rsvp'), newReference('RSVP', now), ev!.id, text(body.name, 80), email, iso(now))
    .run()
  const row = await queryOne<{ ref: string }>(db, `SELECT ref FROM event_rsvps WHERE event_id = ?1 AND email = ?2`, ev!.id, email)
  return { ok: true, ref: row!.ref }
}

export async function saveSubscriber(db: Db, body: Record<string, unknown>, now = Date.now()): Promise<FieldErrors> {
  const errors = validateEmailOnly(body)
  if (Object.keys(errors).length) return errors
  await db.prepare(`INSERT OR IGNORE INTO newsletter_subscribers (email, created_at) VALUES (?1, ?2)`).bind(text(body.email, 254).toLowerCase(), iso(now)).run()
  return {}
}

/* --------------------------- review -------------------------------------- */

export function eventStatement(
  db: Db,
  applicationId: string,
  actorId: string | null,
  kind: ApplicationEventKind,
  from: ApplicationStatus | null,
  to: ApplicationStatus | null,
  note: string,
  now = Date.now(),
) {
  return db
    .prepare(`INSERT INTO application_events (id, application_id, at, actor_user_id, kind, from_status, to_status, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
    .bind(newId('ape'), applicationId, iso(now), actorId, kind, from, to, note.slice(0, 2000))
}

/**
 * The review path: Pending → Under review → Accepted or Rejected. A decision
 * can be reopened to Under review with a note, except an acceptance that
 * already has an account: that account is managed under Accounts instead.
 */
export function allowedNext(status: ApplicationStatus, hasAccount: boolean): ApplicationStatus[] {
  if (status === 'PENDING') return ['UNDER_REVIEW']
  if (status === 'UNDER_REVIEW') return ['ACCEPTED', 'REJECTED']
  if (status === 'ACCEPTED') return hasAccount ? [] : ['UNDER_REVIEW']
  return ['UNDER_REVIEW']
}

/** A move back from a decision needs a reason on record. */
export const needsNote = (from: ApplicationStatus, to: ApplicationStatus) => to === 'UNDER_REVIEW' && (from === 'ACCEPTED' || from === 'REJECTED')

export type ApplicationRow = {
  id: string
  ref: string
  programme: string
  cohort: string
  first_name: string
  last_name: string
  email: string
  phone: string
  country: string
  dob: string
  medical_class: string
  licence_held: string
  logged_hours: number
  experience: string
  statement: string
  funding: string
  status: ApplicationStatus
  late: number
  submitted_at: string
  updated_at: string
  user_id: string | null
  duplicates: number
}

const SELECT_APPLICATIONS = `
  SELECT a.*, (SELECT COUNT(*) FROM applications b WHERE b.email = a.email AND b.cohort = a.cohort AND b.id <> a.id) AS duplicates
    FROM applications a`

function summary(row: ApplicationRow): ApplicationSummaryDTO {
  const intake = findIntake(row.programme, row.cohort)
  return {
    id: row.id,
    ref: row.ref,
    name: `${row.first_name} ${row.last_name}`.trim(),
    email: row.email,
    programme: row.programme,
    programmeTitle: intake?.programme.title ?? row.programme,
    cohort: row.cohort,
    cohortLabel: intake?.cohort.label ?? row.cohort,
    status: row.status,
    submittedAt: row.submitted_at,
    late: row.late === 1,
    possibleDuplicate: row.duplicates > 0,
    accountUserId: row.user_id,
  }
}

export type ApplicationFilter = { status?: ApplicationStatus; programme?: string; cohort?: string }

export async function listApplications(db: Db, filter: ApplicationFilter): Promise<ApplicationListDTO> {
  const rows = await query<ApplicationRow>(
    db,
    `${SELECT_APPLICATIONS}
      WHERE (?1 IS NULL OR a.status = ?1) AND (?2 IS NULL OR a.programme = ?2) AND (?3 IS NULL OR a.cohort = ?3)
      ORDER BY a.submitted_at DESC, a.id DESC LIMIT 500`,
    filter.status ?? null,
    filter.programme ?? null,
    filter.cohort ?? null,
  )
  const counted = await query<{ status: ApplicationStatus; n: number }>(db, `SELECT status, COUNT(*) AS n FROM applications GROUP BY status`)
  const counts = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, counted.find((c) => c.status === s)?.n ?? 0])) as Record<ApplicationStatus, number>
  return { items: rows.map(summary), counts }
}

export const applicationRow = (db: Db, id: string) => queryOne<ApplicationRow>(db, `${SELECT_APPLICATIONS} WHERE a.id = ?1`, id)

/** The next free student number for this course and the intake's year, e.g. PPL-27-00031. */
export async function suggestStudentNo(db: Db, programme: string, cohortStart: string): Promise<string> {
  const stem = `${studentPrefix(programme)}-${cohortStart.slice(2, 4)}-`
  const row = await queryOne<{ last: number | null }>(
    db,
    `SELECT MAX(CAST(substr(student_no, ?2) AS INTEGER)) AS last FROM students WHERE student_no LIKE ?1`,
    `${stem}%`,
    stem.length + 1,
  )
  return `${stem}${String((row?.last ?? 0) + 1).padStart(5, '0')}`
}

export async function applicationDetail(db: Db, id: string): Promise<ApplicationDTO | null> {
  const row = await applicationRow(db, id)
  if (!row) return null
  const intake = findIntake(row.programme, row.cohort)
  const history = await query<ApplicationEventDTO>(
    db,
    `SELECT e.id, e.at, e.kind, u.email AS actorEmail, e.from_status AS fromStatus, e.to_status AS toStatus, e.note
       FROM application_events e LEFT JOIN users u ON u.id = e.actor_user_id
      WHERE e.application_id = ?1 ORDER BY e.at, e.id`,
    id,
  )
  const start = intake?.cohort.start ?? ''
  return {
    ...summary(row),
    phone: row.phone,
    country: row.country,
    dob: row.dob,
    medicalClass: row.medical_class,
    licenceHeld: row.licence_held,
    loggedHours: row.logged_hours,
    experience: row.experience,
    statement: row.statement,
    funding: row.funding,
    cohortStart: start,
    cohortDeadline: intake?.cohort.deadline ?? '',
    updatedAt: row.updated_at,
    history,
    allowedNext: allowedNext(row.status, row.user_id !== null),
    studentId: row.user_id ? ((await queryOne<{ id: string }>(db, `SELECT id FROM students WHERE user_id = ?1`, row.user_id))?.id ?? null) : null,
    accountSuggestion:
      row.status === 'ACCEPTED' && !row.user_id
        ? { studentNo: await suggestStudentNo(db, row.programme, start || today(Date.now())), cohort: `${studentPrefix(row.programme)} ${intake?.cohort.label ?? row.cohort}` }
        : null,
  }
}

/* --------------------------- sign-ups ------------------------------------ */

export async function eventRegistrations(db: Db, now = Date.now()): Promise<EventRegistrationsDTO> {
  const rows = await query<RsvpDTO & { eventId: string }>(
    db,
    `SELECT id, ref, name, email, created_at AS createdAt, event_id AS eventId FROM event_rsvps ORDER BY created_at, id`,
  )
  return {
    events: EVENTS.map((ev) => ({
      id: ev.id,
      title: ev.title,
      date: ev.date,
      time: ev.time,
      past: ev.date < today(now),
      registrations: rows.filter((r) => r.eventId === ev.id).map(({ eventId: _drop, ...r }) => r),
    })),
  }
}

export const subscribers = (db: Db) => query<{ email: string; createdAt: string }>(db, `SELECT email, created_at AS createdAt FROM newsletter_subscribers ORDER BY created_at DESC LIMIT 1000`)
