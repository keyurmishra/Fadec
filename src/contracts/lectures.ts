/*
  Lectures in the student portal (M5).

  A lecture's video is a link to a service the academy already uses. The
  server decides how it plays: a link on an allowed host becomes an embed URL
  the portal frames, and any other https link is offered as a plain link that
  opens in a new tab. The browser never builds an embed URL itself.

  Progress is what FADEC really knows: when a student opened a lecture and
  whether they marked it complete. FADEC cannot see inside an embedded video,
  so there is no watch time and no percentage watched.
*/
import type { StudentLectureQuizDTO } from './quizzes'
import type { Id, IsoDateTime } from './common'
import type { LectureResourceDTO } from './teaching'

/** Hosts whose links play inside the portal. */
export type VideoProvider = 'YOUTUBE' | 'VIMEO' | 'DRIVE'

export type LectureVideoDTO =
  | {
      kind: 'EMBED'
      provider: VideoProvider
      /** The URL the portal frames, built by the server from `sourceUrl`. */
      embedUrl: string
      /** The link the teacher saved. */
      sourceUrl: string
    }
  | {
      kind: 'LINK'
      /** A host FADEC does not embed: the portal opens it in a new tab. */
      sourceUrl: string
      host: string
    }

/**
 * Where a published lecture stands for the student right now, derived on the
 * server from its availability window.
 */
export type StudentLectureAvailability = 'OPEN' | 'NOT_YET_OPEN' | 'CLOSED'

export type StudentOutlineLectureDTO = {
  id: Id
  title: string
  kind: 'VIDEO' | 'TEXT'
  estimatedMinutes: number
  availability: StudentLectureAvailability
  availableFrom: IsoDateTime | null
  availableUntil: IsoDateTime | null
  completed: boolean
}

/** Completed lectures over published lectures on the course, counted by the server. */
export type LectureProgressCountDTO = {
  completed: number
  total: number
}

/** GET /api/student/courses/:courseId. Draft lectures are never sent. */
export type StudentCourseOutlineDTO = {
  courseId: Id
  title: string
  summary: string
  instructorName: string
  progress: LectureProgressCountDTO
  modules: Array<{
    id: Id
    title: string
    chapters: Array<{
      id: Id
      title: string
      lectures: StudentOutlineLectureDTO[]
    }>
  }>
}

export type LectureNeighbourDTO = { id: Id; title: string }

/** GET /api/student/lectures/:lectureId. Only an open lecture is served. */
export type StudentLectureDTO = {
  id: Id
  courseId: Id
  courseTitle: string
  moduleTitle: string
  chapterTitle: string
  title: string
  kind: 'VIDEO' | 'TEXT'
  estimatedMinutes: number
  /** Plain text. The portal renders it as text, never as HTML. */
  notes: string | null
  video: LectureVideoDTO | null
  /** Links only: hosted files have no download route yet. */
  resources: LectureResourceDTO[]
  availableUntil: IsoDateTime | null
  firstOpenedAt: IsoDateTime
  completedAt: IsoDateTime | null
  /** The neighbouring open lectures, in the teacher's order. */
  previous: LectureNeighbourDTO | null
  next: LectureNeighbourDTO | null
  /** Published quizzes the teacher placed under this lecture (M10). */
  quizzes: StudentLectureQuizDTO[]
}

/** POST /api/student/lectures/:lectureId/complete */
export type LectureCompleteRequestDTO = { completed: boolean }

export type LectureCompleteResultDTO = {
  completedAt: IsoDateTime | null
  progress: LectureProgressCountDTO
}

/** What the studio shows for one lecture, from lecture_progress. */
export type LectureProgressStatsDTO = {
  /** Active enrolments on the course. */
  enrolled: number
  /** Enrolled students who have opened the lecture at least once. */
  opened: number
  /** Enrolled students who marked it complete. */
  completed: number
  /** 0–100, completed over enrolled. Null when nobody is enrolled. */
  completionPercent: number | null
}
