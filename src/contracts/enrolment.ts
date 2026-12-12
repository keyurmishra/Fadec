/*
  Courses and enrolment, run by the academy admin (M4).

  The admin creates each course and assigns its one instructor, who then builds
  and publishes it in the studio. Only the admin enrols and withdraws students.
  A withdrawal sets the enrolment to WITHDRAWN and is never a delete: the
  student's submissions, marks and quiz attempts stay with the course.

  Every count here is worked out by the server in the same request. Figures
  FADEC does not measure (attendance, lecture progress) are null, shown as not
  tracked, never estimated.
*/
import type { CourseLevel, CourseStatus } from './catalog'
import type { Id, IsoDateTime } from './common'
import type { LectureProgressCountDTO } from './lectures'

export const COURSE_LEVELS: CourseLevel[] = ['INTRODUCTORY', 'INTERMEDIATE', 'ADVANCED']

/** A teacher record the admin can make a course's instructor. */
export type InstructorOptionDTO = {
  teacherId: Id
  name: string
  email: string
  /** False when the teacher has no active account with the Teacher role: they could not open the course. */
  canTeach: boolean
}

export type AdminCourseDTO = {
  id: Id
  slug: string
  title: string
  summary: string
  category: string
  level: CourseLevel
  status: CourseStatus
  instructor: { teacherId: Id; name: string; email: string }
  activeCount: number
  withdrawnCount: number
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
  publishedAt: IsoDateTime | null
}

/** GET /api/admin/courses: courses plus what the create and edit forms offer. */
export type AdminCourseListDTO = {
  items: AdminCourseDTO[]
  instructors: InstructorOptionDTO[]
  /** Categories already in use, offered as suggestions. */
  categories: string[]
}

/** POST /api/admin/courses. The course starts as a draft in the instructor's studio. */
export type CourseInputDTO = {
  title: string
  summary: string
  category: string
  level: CourseLevel
  instructorId: Id
}

/** PATCH /api/admin/courses/:id. Changing instructorId moves the course to that teacher's studio. */
export type CoursePatchDTO = Partial<CourseInputDTO>

export type EnrolmentStatus = 'ACTIVE' | 'WITHDRAWN'

export type CourseEnrolmentDTO = {
  studentId: Id
  studentNo: string | null
  name: string
  email: string
  cohort: string
  status: EnrolmentStatus
  enrolledAt: IsoDateTime
  /** When the current status was set; null for enrolments made before this was recorded. */
  statusChangedAt: IsoDateTime | null
  /** Whether the student can sign in at all. */
  hasAccount: boolean
}

export type EnrolmentEventKind = 'ENROLLED' | 'WITHDRAWN' | 'REENROLLED'

export type EnrolmentEventDTO = {
  id: Id
  at: IsoDateTime
  kind: EnrolmentEventKind
  studentId: Id
  studentName: string
  courseId: Id
  courseTitle: string
  actorEmail: string | null
  note: string
}

/** GET /api/admin/courses/:id. */
export type AdminCourseDetailDTO = AdminCourseDTO & {
  enrolments: CourseEnrolmentDTO[]
  history: EnrolmentEventDTO[]
  /** Students with no enrolment row on this course yet, grouped by cohort, for "Enrol a cohort". */
  cohorts: { cohort: string; notEnrolled: number }[]
}

/**
 * POST /api/admin/courses/:id/enrolments: either chosen students or a whole
 * cohort. Students already active are left alone; withdrawn ones are re-enrolled.
 */
export type EnrolStudentsRequestDTO = { studentIds?: Id[]; cohort?: string }

export type EnrolResultDTO = { enrolled: number; reenrolled: number; alreadyActive: number; detail: AdminCourseDetailDTO }

/** POST /api/admin/courses/:id/enrolments/:studentId/withdraw. */
export type WithdrawRequestDTO = { note?: string }

/** GET /api/admin/students?q=: a student record the admin can enrol. */
export type StudentOptionDTO = {
  studentId: Id
  studentNo: string | null
  name: string
  email: string
  cohort: string
  hasAccount: boolean
  activeCourseIds: Id[]
}

/** GET /api/admin/students/:id/enrolments: one student's courses, for Accounts and applications. */
export type StudentEnrolmentsDTO = {
  student: StudentOptionDTO
  enrolments: Array<{ courseId: Id; courseTitle: string; courseStatus: CourseStatus; status: EnrolmentStatus; enrolledAt: IsoDateTime; statusChangedAt: IsoDateTime | null }>
  /** Courses the student could be enrolled in: not archived, and not already active. */
  available: Array<{ courseId: Id; title: string; category: string; status: CourseStatus }>
}

/* ------------------------------ teacher ---------------------------------- */

/** One student on a course roster in the studio. */
export type RosterStudentDTO = {
  studentId: Id
  studentNo: string | null
  name: string
  cohort: string
  enrolledAt: IsoDateTime
  /** Distinct published assignments on this course the student has handed in. */
  assignmentsHandedIn: number
  /** Quizzes on this course with at least one handed-in attempt. */
  quizzesAttempted: number
  /** 0–100 from the course's registers, or null when no register counts for this student yet. */
  attendancePercent: number | null
  /** Published lectures on this course the student has marked complete. */
  lecturesCompleted: number
}

/** GET /api/teacher/roster: the caller's own courses only. */
export type TeacherRosterDTO = {
  courses: Array<{
    courseId: Id
    title: string
    status: CourseStatus
    /** Published assignments and quizzes, the denominators for the counts above. */
    assignmentsSet: number
    quizzesSet: number
    /** Published lectures, the denominator for `lecturesCompleted`. */
    lecturesPublished: number
    students: RosterStudentDTO[]
  }>
}

/* ------------------------------ student ---------------------------------- */

export type StudentCourseDTO = {
  courseId: Id
  title: string
  summary: string
  category: string
  level: CourseLevel
  instructorName: string
  enrolledAt: IsoDateTime
  openAssignments: number
  openQuizzes: number
  /** Completed of published lectures, counted by the server. */
  lectures: LectureProgressCountDTO
}

/** GET /api/student/courses: published courses the student is actively enrolled in. */
export type StudentCoursesDTO = {
  items: StudentCourseDTO[]
  /** Active enrolments on courses the instructor has not published yet. Titles stay private until then. */
  preparingCount: number
}
