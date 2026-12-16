/*
  Announcements (M7).

  A teacher posts to one or more of their own courses. The academy office
  posts academy notices, to every student and, when it chooses, every
  teacher, and can also post to any course. An announcement is a DRAFT until
  published. Students never see drafts. A withdrawn announcement is hidden
  from readers but kept on the record.

  "Read" means the reader opened it in the portal, nothing more. No email or
  other delivery exists yet: that waits for an approved provider.

  The server derives the pin (a pin lasts PIN_DAYS from when it was set),
  read counts, the audience and what each caller may change.
*/
import type { Id, IsoDateTime } from './common'

export const ANNOUNCEMENT_SCOPES = ['COURSE', 'ACADEMY'] as const
export type AnnouncementScope = (typeof ANNOUNCEMENT_SCOPES)[number]

export type AnnouncementStatus = 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN'

/** How long a pin keeps an announcement at the top. */
export const PIN_DAYS = 30
export const ANNOUNCEMENT_TITLE_MAX = 120
export const ANNOUNCEMENT_BODY_MAX = 5000

export type AnnouncementAuthorDTO = {
  role: 'TEACHER' | 'ADMIN'
  /** The teacher's name, or "Academy office". */
  name: string
}

export type AnnouncementCourseDTO = { id: Id; title: string }

/** An announcement as its author or the office manages it. */
export type ManagedAnnouncementDTO = {
  id: Id
  scope: AnnouncementScope
  status: AnnouncementStatus
  title: string
  body: string
  courses: AnnouncementCourseDTO[]
  /** Academy notices: teachers receive it too. Always false on course posts. */
  includesTeachers: boolean
  author: AnnouncementAuthorDTO
  /** The author asked for a pin (on a draft, the pin starts at publishing). */
  pinRequested: boolean
  /** Pinned right now, by the server clock. */
  pinned: boolean
  pinnedUntil: IsoDateTime | null
  publishedAt: IsoDateTime | null
  editedAt: IsoDateTime | null
  withdrawnAt: IsoDateTime | null
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
  /** Readers it is addressed to now, and how many of them have opened it. Zero on drafts. */
  audienceCount: number
  readCount: number
  /** The caller may edit, publish or withdraw it. */
  canEdit: boolean
  canWithdraw: boolean
}

export type AnnouncementReaderDTO = {
  kind: 'STUDENT' | 'TEACHER'
  id: Id
  name: string
  /** Null until they open it. */
  readAt: IsoDateTime | null
}

export type AnnouncementRevisionDTO = {
  title: string
  body: string
  /** When this earlier version was replaced. */
  replacedAt: IsoDateTime
  by: string
}

export type AnnouncementDetailDTO = ManagedAnnouncementDTO & {
  readers: AnnouncementReaderDTO[]
  revisions: AnnouncementRevisionDTO[]
}

/** What the author sends to create or change an announcement. */
export type AnnouncementInputDTO = {
  title: string
  body: string
  /** COURSE scope: the courses it goes to. Only changeable while a draft. */
  courseIds?: Id[]
  /** Office only. */
  scope?: AnnouncementScope
  includeTeachers?: boolean
  pinned?: boolean
  /** true publishes now, false (or absent) keeps or saves it as a draft. */
  publish?: boolean
}

/** An announcement as a reader sees it. */
export type ReaderAnnouncementDTO = {
  id: Id
  scope: AnnouncementScope
  title: string
  body: string
  courses: AnnouncementCourseDTO[]
  authorName: string
  pinned: boolean
  publishedAt: IsoDateTime
  editedAt: IsoDateTime | null
  readAt: IsoDateTime | null
}

export type StudentAnnouncementsDTO = {
  items: ReaderAnnouncementDTO[]
  unread: number
}

export type TeacherAnnouncementsDTO = {
  /** Everything this teacher wrote, drafts included, newest first. */
  mine: ManagedAnnouncementDTO[]
  /** Academy notices for teachers and office posts on the teacher's courses. */
  fromOffice: ReaderAnnouncementDTO[]
  unreadFromOffice: number
  courses: { id: Id; title: string; archived: boolean }[]
}

export type AdminAnnouncementsDTO = {
  items: ManagedAnnouncementDTO[]
  courses: { id: Id; title: string; archived: boolean }[]
}
