import type { CourseLevel, CourseStatus } from '../contracts/catalog'
import type { ApplicationStatus } from '../contracts/admissions'
import type { Tone } from '../components/ui'

export const STATUS_LABEL: Record<ApplicationStatus, string> = {
  PENDING: 'Pending',
  UNDER_REVIEW: 'Under review',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
}

export const STATUS_TONE: Record<ApplicationStatus, Tone> = {
  PENDING: 'amber',
  UNDER_REVIEW: 'blue',
  ACCEPTED: 'lime',
  REJECTED: 'danger',
}

/** The button that moves an application to each status. */
export const STATUS_ACTION: Record<ApplicationStatus, string> = {
  PENDING: 'Back to pending',
  UNDER_REVIEW: 'Start review',
  ACCEPTED: 'Accept',
  REJECTED: 'Reject',
}

export const FUNDING_LABEL: Record<string, string> = {
  self: 'Self-funded',
  employer: 'Employer sponsored',
  loan: 'Bank loan or cadet scheme',
  scholarship: 'Applying for a bursary',
}

/** "18 Jan 2027" for a calendar date, without shifting it by the viewer's time zone. */
export const fmtDay = (day: string) =>
  day ? new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''


export const COURSE_STATUS_LABEL: Record<CourseStatus, string> = {
  DRAFT: 'Draft',
  IN_REVIEW: 'In review',
  PUBLISHED: 'Published',
  UNPUBLISHED: 'Unpublished',
  ARCHIVED: 'Archived',
}

export const COURSE_STATUS_TONE: Record<CourseStatus, Tone> = {
  DRAFT: 'amber',
  IN_REVIEW: 'blue',
  PUBLISHED: 'lime',
  UNPUBLISHED: 'neutral',
  ARCHIVED: 'neutral',
}

export const LEVEL_LABEL: Record<CourseLevel, string> = { INTRODUCTORY: 'Introductory', INTERMEDIATE: 'Intermediate', ADVANCED: 'Advanced' }
