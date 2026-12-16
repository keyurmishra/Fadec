/*
  Class sessions, attendance and monthly progress (M6).

  The server derives everything a screen would otherwise guess: whether a
  register can be taken yet, until when a teacher may edit it, each student's
  attendance percentage, and the monthly figures behind every chart.

  Attendance % = (Present + Late) / (Present + Late + Absent), over sessions
  that were held (not cancelled) and have a register. Excused absences are
  left out. A session without a register counts for nobody.
*/
import type { Id, IsoDateTime } from './common'

export const SESSION_KINDS = ['GROUND_SCHOOL', 'BRIEFING', 'SIMULATOR', 'TUTORIAL'] as const
export type SessionKind = (typeof SESSION_KINDS)[number]

export const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'] as const
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number]

/** How many days after a session ends its teacher may still change the register. */
export const TEACHER_REGISTER_DAYS = 7

/**
 * Where a session's register stands, derived on the server:
 * NOT_STARTED (too early), DUE (open to the teacher, not yet taken),
 * TAKEN (open to the teacher, taken), LOCKED (past the teacher's window: the
 * office corrects it), CANCELLED.
 */
export type RegisterState = 'NOT_STARTED' | 'DUE' | 'TAKEN' | 'LOCKED' | 'CANCELLED'

export type ClassSessionDTO = {
  id: Id
  courseId: Id
  courseTitle: string
  title: string
  kind: SessionKind
  startsAt: IsoDateTime
  endsAt: IsoDateTime
  location: string
  meetingUrl: string | null
  seriesId: Id | null
  status: 'SCHEDULED' | 'CANCELLED'
  cancelNote: string
  registerState: RegisterState
  registerTakenAt: IsoDateTime | null
  /** Until when the teacher may take or change the register. */
  teacherEditableUntil: IsoDateTime
  /** Marks on the register so far, by status. */
  counts: Record<AttendanceStatus, number>
}

/** POST /api/teacher/sessions. `repeatWeeks` 1 makes a single session. */
export type SessionInputDTO = {
  courseId: Id
  title: string
  kind: SessionKind
  startsAt: IsoDateTime
  durationMinutes: number
  location?: string
  meetingUrl?: string | null
  repeatWeeks?: number
}

export type SessionPatchDTO = Partial<Pick<SessionInputDTO, 'title' | 'kind' | 'startsAt' | 'durationMinutes' | 'location' | 'meetingUrl'>>

export type SessionCreatedDTO = {
  sessions: ClassSessionDTO[]
  /** The teacher's other sessions that overlap the new ones. A warning, not a refusal. */
  clashes: Array<{ id: Id; title: string; courseTitle: string; startsAt: IsoDateTime }>
}

/** GET /api/teacher/sessions?from=&to= */
export type TeacherSessionsDTO = {
  from: IsoDateTime
  to: IsoDateTime
  items: ClassSessionDTO[]
  courses: Array<{ id: Id; title: string; archived: boolean }>
}

export type RegisterEntryDTO = {
  studentId: Id
  studentNo: string | null
  name: string
  /** False for a student marked earlier who has since left the course. */
  activeEnrolment: boolean
  status: AttendanceStatus | null
  note: string
  markedAt: IsoDateTime | null
  markedBy: string | null
}

export type AttendanceCorrectionDTO = {
  id: Id
  studentName: string
  previousStatus: AttendanceStatus
  newStatus: AttendanceStatus
  at: IsoDateTime
  by: string
  reason: string
}

/** GET /api/teacher/sessions/:id and GET /api/admin/sessions/:id */
export type SessionRegisterDTO = {
  session: ClassSessionDTO
  /** Whether the caller may save the register now. */
  canEdit: boolean
  /** Why not, when canEdit is false. */
  lockedReason: string | null
  entries: RegisterEntryDTO[]
  corrections: AttendanceCorrectionDTO[]
}

/** PUT .../register. Every active student on the register needs a mark. */
export type RegisterSaveDTO = {
  marks: Array<{ studentId: Id; status: AttendanceStatus; note?: string }>
  /** Required from the office. */
  reason?: string
}

export type AttendanceSummaryDTO = {
  present: number
  late: number
  absent: number
  excused: number
  /** 0–100, null when no counted session has a register yet. */
  percent: number | null
}

/** GET /api/teacher/attendance */
export type TeacherAttendanceDTO = {
  /** Started, not cancelled, no register, still inside the teacher's window. */
  registersDue: ClassSessionDTO[]
  /** Past the teacher's window without a register: only the office can fill these in now. */
  registersMissed: number
  courses: Array<{
    courseId: Id
    title: string
    sessionsHeld: number
    students: Array<{ studentId: Id; studentNo: string | null; name: string } & AttendanceSummaryDTO>
  }>
}

/* ----------------------------- monthly progress -------------------------- */

/** A monthly average and how many records it is built from. Null value means no records that month. */
export type MonthlyFigureDTO = { value: number | null; count: number }

export type MonthlyPointDTO = {
  /** UTC calendar month, "2026-11". */
  month: string
  /** Attendance %, over counted marks in sessions that started that month. */
  attendance: MonthlyFigureDTO
  /** Average published assignment mark, % of the maximum, by hand-in month. */
  assignments: MonthlyFigureDTO
  /** Average released quiz score, %, by submission month. */
  quizzes: MonthlyFigureDTO
  /** Lectures marked complete that month. */
  lecturesCompleted: number
}

export type PerformanceDTO = {
  /** What the figures cover, for the chart's heading. */
  scope: { courseId: Id | null; courseTitle: string | null; studentId: Id | null; studentName: string | null }
  /** Oldest first, ending with the current month. */
  months: MonthlyPointDTO[]
  /** Totals over the whole period shown. */
  totals: { attendance: AttendanceSummaryDTO; assignments: MonthlyFigureDTO; quizzes: MonthlyFigureDTO; lecturesCompleted: number }
}

/* ----------------------------- student portal ---------------------------- */

/** GET /api/student/timetable: the next weeks and the last few days. */
export type StudentTimetableDTO = {
  from: IsoDateTime
  to: IsoDateTime
  items: Array<Omit<ClassSessionDTO, 'registerState' | 'teacherEditableUntil' | 'counts' | 'registerTakenAt'> & { myStatus: AttendanceStatus | null }>
}

/** GET /api/student/progress */
export type StudentProgressDTO = {
  overall: PerformanceDTO
  courses: Array<{
    courseId: Id
    title: string
    attendance: AttendanceSummaryDTO
    performance: PerformanceDTO
    /** The student's own marks, newest first. */
    recent: Array<{ sessionId: Id; title: string; startsAt: IsoDateTime; status: AttendanceStatus; note: string }>
  }>
}

/* ----------------------------- admin ------------------------------------- */

/** GET /api/admin/courses/:id/attendance */
export type AdminCourseAttendanceDTO = {
  sessions: ClassSessionDTO[]
  students: Array<{ studentId: Id; studentNo: string | null; name: string } & AttendanceSummaryDTO>
  performance: PerformanceDTO
}
