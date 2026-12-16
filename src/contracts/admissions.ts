/*
  Admissions: applications from the public Apply form, their review by the
  academy admin, and the open-day RSVPs and newsletter sign-ups the public site
  collects (M3).

  The server derives everything a screen would otherwise guess: whether an
  application arrived after its intake's deadline, which status changes are
  allowed next, the counts per status, a possible duplicate, and the suggested
  student number when an account is made from an accepted application.
*/
import type { CreateAccountResultDTO } from './auth'
import type { Id, IsoDate, IsoDateTime } from './common'

export type ApplicationStatus = 'PENDING' | 'UNDER_REVIEW' | 'ACCEPTED' | 'REJECTED'

export const APPLICATION_STATUSES: ApplicationStatus[] = ['PENDING', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED']

/** POST /api/applications answers 201 with the reference the applicant keeps. */
export type SubmitApplicationResultDTO = { ok: true; ref: string }

/** One row of the admin Applications list. */
export type ApplicationSummaryDTO = {
  id: Id
  ref: string
  name: string
  email: string
  programme: string
  programmeTitle: string
  cohort: string
  cohortLabel: string
  status: ApplicationStatus
  submittedAt: IsoDateTime
  /** Submitted after the intake's application deadline. */
  late: boolean
  /** Another application with the same email for the same intake exists. */
  possibleDuplicate: boolean
  /** The account made from this application, once there is one. */
  accountUserId: Id | null
}

/** GET /api/admin/applications. Counts cover every application, whatever the filter. */
export type ApplicationListDTO = {
  items: ApplicationSummaryDTO[]
  counts: Record<ApplicationStatus, number>
}

export type ApplicationEventKind = 'SUBMITTED' | 'STATUS_CHANGED' | 'NOTE' | 'ACCOUNT_CREATED'

/** One entry of an application's history. Notes are visible to staff only. */
export type ApplicationEventDTO = {
  id: Id
  at: IsoDateTime
  kind: ApplicationEventKind
  /** Null for the applicant's own submission. */
  actorEmail: string | null
  fromStatus: ApplicationStatus | null
  toStatus: ApplicationStatus | null
  note: string
}

/** GET /api/admin/applications/:id: every answer from the form, plus its history. */
export type ApplicationDTO = ApplicationSummaryDTO & {
  phone: string
  country: string
  dob: IsoDate
  medicalClass: string
  licenceHeld: string
  loggedHours: number
  experience: string
  statement: string
  funding: string
  cohortStart: IsoDate
  cohortDeadline: IsoDate
  updatedAt: IsoDateTime
  history: ApplicationEventDTO[]
  /** Status changes the server will accept now. A reopen (back to UNDER_REVIEW from a decision) needs a note. */
  allowedNext: ApplicationStatus[]
  /** The student record of the account made from this application, for enrolling them in courses. */
  studentId: Id | null
  /** Prefill for "Create student account", while the application is accepted and has no account. */
  accountSuggestion: { studentNo: string; cohort: string } | null
}

/** POST /api/admin/applications/:id/status. */
/** notify: email the applicant about an accept or reject. Defaults to true (M9). */
export type ChangeApplicationStatusRequestDTO = { status: ApplicationStatus; note?: string; notify?: boolean }

/** POST /api/admin/applications/:id/notes. */
export type AddApplicationNoteRequestDTO = { note: string }

/** POST /api/admin/applications/:id/account: a student account for an accepted application. */
export type CreateApplicantAccountRequestDTO = { studentNo: string; cohort: string }

export type CreateApplicantAccountResultDTO = CreateAccountResultDTO

/** One person registered for an event. */
export type RsvpDTO = { id: Id; ref: string; name: string; email: string; createdAt: IsoDateTime }

/** GET /api/admin/rsvps: every event on the site, with who registered. */
export type EventRegistrationsDTO = {
  events: { id: string; title: string; date: IsoDate; time: string; past: boolean; registrations: RsvpDTO[] }[]
}

/** GET /api/admin/subscribers. Nothing is sent to them yet. */
export type SubscribersDTO = { items: { email: string; createdAt: IsoDateTime }[] }
