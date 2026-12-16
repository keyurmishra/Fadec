/*
  Courses and enrolment (M4): the admin's course list, course creation and
  editing, instructor reassignment, archiving, and enrolment; the teacher's
  roster; the student's own course list.

  Enrolment writes are set-based: one batch of a handful of statements enrols
  two students or a cohort of two hundred alike, atomically, with an event row
  per student. History rows are written before the state change in the same
  batch, so their WHERE clauses see exactly the rows the change will touch.
*/
import type { CourseLevel, CourseStatus } from '../contracts/catalog'
import type {
  AdminCourseDetailDTO,
  AdminCourseDTO,
  CourseEnrolmentDTO,
  CourseInputDTO,
  EnrolmentEventDTO,
  InstructorOptionDTO,
  RosterStudentDTO,
  StudentCourseDTO,
  StudentCoursesDTO,
  StudentEnrolmentsDTO,
  StudentOptionDTO,
  TeacherRosterDTO,
} from '../contracts/enrolment'
import { COURSE_LEVELS } from '../contracts/enrolment'
import type { FieldErrors } from '../shared/validation'
import { assignmentsForStudent } from '../teacher/student-assignments'
import { quizzesForStudent } from '../teacher/student-quizzes'
import { query, queryOne, type Db } from '../teacher/sql'
import { lectureCountsFor } from './student-lectures'
import { rosterAttendance } from './attendance'

const iso = (ms: number) => new Date(ms).toISOString()
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/* ------------------------------ courses ---------------------------------- */

type CourseRow = {
  id: string
  slug: string
  title: string
  summary: string
  category: string
  level: CourseLevel
  status: CourseStatus
  instructor_id: string
  instructor_name: string
  instructor_email: string
  active_count: number
  withdrawn_count: number
  created_at: string
  updated_at: string
  published_at: string | null
}

const SELECT_COURSES = `
  SELECT c.id, c.slug, c.title, c.summary, c.category, c.level, c.status, c.instructor_id, c.created_at, c.updated_at, c.published_at,
         t.name AS instructor_name, t.email AS instructor_email,
         (SELECT COUNT(*) FROM course_enrolments e WHERE e.course_id = c.id AND e.status = 'ACTIVE') AS active_count,
         (SELECT COUNT(*) FROM course_enrolments e WHERE e.course_id = c.id AND e.status = 'WITHDRAWN') AS withdrawn_count
    FROM courses c JOIN teachers t ON t.id = c.instructor_id`

const courseDTO = (r: CourseRow): AdminCourseDTO => ({
  id: r.id,
  slug: r.slug,
  title: r.title,
  summary: r.summary,
  category: r.category,
  level: r.level,
  status: r.status,
  instructor: { teacherId: r.instructor_id, name: r.instructor_name, email: r.instructor_email },
  activeCount: r.active_count,
  withdrawnCount: r.withdrawn_count,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  publishedAt: r.published_at,
})

export async function adminCourses(db: Db): Promise<AdminCourseDTO[]> {
  const rows = await query<CourseRow>(db, `${SELECT_COURSES} ORDER BY c.status = 'ARCHIVED', c.title COLLATE NOCASE, c.id`)
  return rows.map(courseDTO)
}

export async function adminCourse(db: Db, id: string): Promise<AdminCourseDTO | null> {
  const row = await queryOne<CourseRow>(db, `${SELECT_COURSES} WHERE c.id = ?1`, id)
  return row && courseDTO(row)
}

/** Teachers the admin can assign. Only one with an active account holding the Teacher role can open the course. */
export async function instructorOptions(db: Db): Promise<InstructorOptionDTO[]> {
  const rows = await query<{ id: string; name: string; email: string; can_teach: number }>(
    db,
    `SELECT t.id, t.name, t.email,
            EXISTS (SELECT 1 FROM users u JOIN user_roles r ON r.user_id = u.id AND r.role = 'TEACHER'
                     WHERE u.id = t.user_id AND u.status = 'ACTIVE') AS can_teach
       FROM teachers t ORDER BY t.name COLLATE NOCASE`,
  )
  return rows.map((r) => ({ teacherId: r.id, name: r.name, email: r.email, canTeach: r.can_teach === 1 }))
}

export async function categoriesInUse(db: Db): Promise<string[]> {
  const rows = await query<{ category: string }>(db, `SELECT DISTINCT category FROM courses ORDER BY category COLLATE NOCASE`)
  return rows.map((r) => r.category)
}

/**
 * Checks a full course (create) or only the fields present (edit). The
 * instructor must be able to open the course, or it would be stranded.
 */
export async function courseInput(db: Db, body: Record<string, unknown>, partial: boolean): Promise<{ values: Partial<CourseInputDTO>; errors: FieldErrors }> {
  const errors: FieldErrors = {}
  const values: Partial<CourseInputDTO> = {}
  const has = (k: string) => !partial || body[k] !== undefined

  if (has('title')) {
    const title = text(body.title)
    if (title.length < 3) errors.title = 'Give the course a title of at least 3 characters.'
    else if (title.length > 120) errors.title = 'Keep the title under 120 characters.'
    else values.title = title
  }
  if (has('summary')) {
    const summary = text(body.summary)
    if (summary.length < 10) errors.summary = 'Write a summary of at least 10 characters.'
    else if (summary.length > 400) errors.summary = 'Keep the summary under 400 characters.'
    else values.summary = summary
  }
  if (has('category')) {
    const category = text(body.category)
    if (category.length < 2) errors.category = 'Enter a category, e.g. Licence or Rating.'
    else if (category.length > 40) errors.category = 'Keep the category under 40 characters.'
    else values.category = category
  }
  if (has('level')) {
    if (!COURSE_LEVELS.includes(body.level as CourseLevel)) errors.level = 'Choose introductory, intermediate or advanced.'
    else values.level = body.level as CourseLevel
  }
  if (has('instructorId')) {
    const id = text(body.instructorId)
    const option = id ? (await instructorOptions(db)).find((o) => o.teacherId === id) : undefined
    if (!option) errors.instructorId = 'Choose the course’s instructor.'
    else if (!option.canTeach) errors.instructorId = `${option.name} has no active teacher account, so they could not open this course.`
    else values.instructorId = id
  }
  return { values, errors }
}

/** A URL slug from the title, made unique with -2, -3 … */
export async function uniqueSlug(db: Db, title: string, exceptId: string | null = null): Promise<string> {
  const base =
    title
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'course'
  const taken = new Set(
    (await query<{ slug: string }>(db, `SELECT slug FROM courses WHERE (slug = ?1 OR slug LIKE ?2) AND id IS NOT ?3`, base, `${base}-%`, exceptId)).map((r) => r.slug),
  )
  if (!taken.has(base)) return base
  for (let n = 2; ; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
}

export const newCourseId = () => `crs-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`

/* ------------------------------ enrolment -------------------------------- */

type EnrolmentRow = {
  student_id: string
  student_no: string | null
  name: string
  email: string
  cohort: string
  status: 'ACTIVE' | 'WITHDRAWN'
  enrolled_at: string
  status_changed_at: string | null
  has_account: number
}

const eventsSql = (where: string) => `
  SELECT v.id, v.at, v.kind, v.student_id AS studentId, s.name AS studentName, v.course_id AS courseId, c.title AS courseTitle,
         u.email AS actorEmail, v.note
    FROM enrolment_events v JOIN students s ON s.id = v.student_id JOIN courses c ON c.id = v.course_id
    LEFT JOIN users u ON u.id = v.actor_user_id
   WHERE ${where} ORDER BY v.at DESC, v.id DESC LIMIT 200`

export async function adminCourseDetail(db: Db, id: string): Promise<AdminCourseDetailDTO | null> {
  const course = await adminCourse(db, id)
  if (!course) return null
  const [rows, history, cohorts] = await Promise.all([
    query<EnrolmentRow>(
      db,
      `SELECT s.id AS student_id, s.student_no, s.name, s.email, s.cohort, e.status, e.enrolled_at, e.status_changed_at,
              EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND u.status = 'ACTIVE') AS has_account
         FROM course_enrolments e JOIN students s ON s.id = e.student_id
        WHERE e.course_id = ?1 ORDER BY e.status, s.name COLLATE NOCASE`,
      id,
    ),
    query<EnrolmentEventDTO>(db, eventsSql('v.course_id = ?1'), id),
    query<{ cohort: string; notEnrolled: number }>(
      db,
      `SELECT s.cohort, SUM(NOT EXISTS (SELECT 1 FROM course_enrolments e WHERE e.course_id = ?1 AND e.student_id = s.id)) AS notEnrolled
         FROM students s GROUP BY s.cohort ORDER BY s.cohort COLLATE NOCASE`,
      id,
    ),
  ])
  const enrolments: CourseEnrolmentDTO[] = rows.map((r) => ({
    studentId: r.student_id,
    studentNo: r.student_no,
    name: r.name,
    email: r.email,
    cohort: r.cohort,
    status: r.status,
    enrolledAt: r.enrolled_at,
    statusChangedAt: r.status_changed_at,
    hasAccount: r.has_account === 1,
  }))
  return { ...course, enrolments, history, cohorts }
}

/** The students a request names: chosen ids, or everyone in a cohort. A SQL set plus its one parameter. */
export type Target = { sql: string; param: string }
export const byIds = (ids: string[]): Target => ({ sql: `SELECT s.id FROM students s WHERE s.id IN (SELECT value FROM json_each(?2))`, param: JSON.stringify(ids) })
export const byCohort = (cohort: string): Target => ({ sql: `SELECT s.id FROM students s WHERE s.cohort = ?2`, param: cohort })

export async function existingStudentIds(db: Db, ids: string[]): Promise<Set<string>> {
  const rows = await query<{ id: string }>(db, `SELECT id FROM students WHERE id IN (SELECT value FROM json_each(?1))`, JSON.stringify(ids))
  return new Set(rows.map((r) => r.id))
}

/** How an enrol request would land, read just before writing it. */
export async function enrolCounts(db: Db, courseId: string, target: Target) {
  const row = await queryOne<{ total: number; active: number; withdrawn: number }>(
    db,
    `SELECT COUNT(*) AS total,
            SUM(EXISTS (SELECT 1 FROM course_enrolments e WHERE e.course_id = ?1 AND e.student_id = t.id AND e.status = 'ACTIVE')) AS active,
            SUM(EXISTS (SELECT 1 FROM course_enrolments e WHERE e.course_id = ?1 AND e.student_id = t.id AND e.status = 'WITHDRAWN')) AS withdrawn
       FROM (${target.sql}) t`,
    courseId,
    target.param,
  )
  const total = row?.total ?? 0
  const active = row?.active ?? 0
  const withdrawn = row?.withdrawn ?? 0
  return { total, alreadyActive: active, reenrolled: withdrawn, enrolled: total - active - withdrawn }
}

const EVENT_ID = `'enr-' || lower(hex(randomblob(9)))`

/** Statements that enrol everyone in the target on the course: new rows, re-enrolments, and an event for each. */
export function enrolStatements(db: Db, courseId: string, target: Target, actorId: string, now: number): D1PreparedStatement[] {
  const at = iso(now)
  return [
    db
      .prepare(
        `INSERT INTO enrolment_events (id, course_id, student_id, at, actor_user_id, kind, note)
         SELECT ${EVENT_ID}, ?1, e.student_id, ?3, ?4, 'REENROLLED', ''
           FROM course_enrolments e WHERE e.course_id = ?1 AND e.status = 'WITHDRAWN' AND e.student_id IN (${target.sql})`,
      )
      .bind(courseId, target.param, at, actorId),
    db
      .prepare(
        `UPDATE course_enrolments SET status = 'ACTIVE', status_changed_at = ?3
          WHERE course_id = ?1 AND status = 'WITHDRAWN' AND student_id IN (${target.sql})`,
      )
      .bind(courseId, target.param, at),
    db
      .prepare(
        `INSERT INTO enrolment_events (id, course_id, student_id, at, actor_user_id, kind, note)
         SELECT ${EVENT_ID}, ?1, t.id, ?3, ?4, 'ENROLLED', ''
           FROM (${target.sql}) t WHERE NOT EXISTS (SELECT 1 FROM course_enrolments e WHERE e.course_id = ?1 AND e.student_id = t.id)`,
      )
      .bind(courseId, target.param, at, actorId),
    db
      .prepare(
        `INSERT OR IGNORE INTO course_enrolments (course_id, student_id, enrolled_at, status, status_changed_at)
         SELECT ?1, t.id, ?3, 'ACTIVE', ?3 FROM (${target.sql}) t`,
      )
      .bind(courseId, target.param, at),
  ]
}

/** Statements that withdraw one active enrolment, with its event. Nothing else about the student changes. */
export function withdrawStatements(db: Db, courseId: string, studentId: string, actorId: string, note: string, now: number): D1PreparedStatement[] {
  const at = iso(now)
  return [
    db
      .prepare(
        `INSERT INTO enrolment_events (id, course_id, student_id, at, actor_user_id, kind, note)
         SELECT ${EVENT_ID}, ?1, ?2, ?3, ?4, 'WITHDRAWN', ?5
          WHERE EXISTS (SELECT 1 FROM course_enrolments WHERE course_id = ?1 AND student_id = ?2 AND status = 'ACTIVE')`,
      )
      .bind(courseId, studentId, at, actorId, note.slice(0, 500)),
    db.prepare(`UPDATE course_enrolments SET status = 'WITHDRAWN', status_changed_at = ?3 WHERE course_id = ?1 AND student_id = ?2 AND status = 'ACTIVE'`).bind(courseId, studentId, at),
  ]
}

export const enrolmentStatus = (db: Db, courseId: string, studentId: string) =>
  queryOne<{ status: 'ACTIVE' | 'WITHDRAWN' }>(db, `SELECT status FROM course_enrolments WHERE course_id = ?1 AND student_id = ?2`, courseId, studentId)

/* ------------------------------ students --------------------------------- */

type StudentRow = { id: string; student_no: string | null; name: string; email: string; cohort: string; has_account: number; active: string | null }

const SELECT_STUDENTS = `
  SELECT s.id, s.student_no, s.name, s.email, s.cohort,
         EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id AND u.status = 'ACTIVE') AS has_account,
         (SELECT group_concat(e.course_id) FROM course_enrolments e WHERE e.student_id = s.id AND e.status = 'ACTIVE') AS active
    FROM students s`

const studentOption = (r: StudentRow): StudentOptionDTO => ({
  studentId: r.id,
  studentNo: r.student_no,
  name: r.name,
  email: r.email,
  cohort: r.cohort,
  hasAccount: r.has_account === 1,
  activeCourseIds: r.active ? r.active.split(',') : [],
})

/** Up to 25 students matching a name, email, student number or cohort. Wildcards in the search are taken literally. */
export async function searchStudents(db: Db, q: string): Promise<StudentOptionDTO[]> {
  const term = q.trim().slice(0, 80).toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)
  const rows = await query<StudentRow>(
    db,
    `${SELECT_STUDENTS}
      WHERE ?1 = '' OR lower(s.name) LIKE ?2 ESCAPE '\\' OR lower(s.email) LIKE ?2 ESCAPE '\\'
         OR lower(coalesce(s.student_no, '')) LIKE ?2 ESCAPE '\\' OR lower(s.cohort) LIKE ?2 ESCAPE '\\'
      ORDER BY s.name COLLATE NOCASE LIMIT 25`,
    term,
    `%${term}%`,
  )
  return rows.map(studentOption)
}

export async function studentEnrolments(db: Db, studentId: string): Promise<StudentEnrolmentsDTO | null> {
  const student = await queryOne<StudentRow>(db, `${SELECT_STUDENTS} WHERE s.id = ?1`, studentId)
  if (!student) return null
  const [enrolments, available] = await Promise.all([
    query<StudentEnrolmentsDTO['enrolments'][number]>(
      db,
      `SELECT c.id AS courseId, c.title AS courseTitle, c.status AS courseStatus, e.status, e.enrolled_at AS enrolledAt, e.status_changed_at AS statusChangedAt
         FROM course_enrolments e JOIN courses c ON c.id = e.course_id WHERE e.student_id = ?1 ORDER BY e.status, c.title COLLATE NOCASE`,
      studentId,
    ),
    query<StudentEnrolmentsDTO['available'][number]>(
      db,
      `SELECT c.id AS courseId, c.title, c.category, c.status FROM courses c
        WHERE c.status <> 'ARCHIVED'
          AND NOT EXISTS (SELECT 1 FROM course_enrolments e WHERE e.course_id = c.id AND e.student_id = ?1 AND e.status = 'ACTIVE')
        ORDER BY c.title COLLATE NOCASE`,
      studentId,
    ),
  ])
  return { student: studentOption(student), enrolments, available }
}

export const studentUserId = async (db: Db, studentId: string) =>
  (await queryOne<{ user_id: string | null }>(db, `SELECT user_id FROM students WHERE id = ?1`, studentId))?.user_id ?? null

/* ------------------------------ teacher roster --------------------------- */

export async function teacherRoster(db: Db, teacherId: string): Promise<TeacherRosterDTO> {
  const courses = await query<{ id: string; title: string; status: CourseStatus; assignments_set: number; quizzes_set: number; lectures_published: number }>(
    db,
    `SELECT c.id, c.title, c.status,
            (SELECT COUNT(*) FROM assignments a WHERE a.course_id = c.id AND a.published_at IS NOT NULL) AS assignments_set,
            (SELECT COUNT(*) FROM quizzes z WHERE z.course_id = c.id AND z.published_at IS NOT NULL) AS quizzes_set,
            (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id AND l.status = 'PUBLISHED' AND l.chapter_id IS NOT NULL) AS lectures_published
       FROM courses c WHERE c.instructor_id = ?1 ORDER BY c.position, c.id`,
    teacherId,
  )
  const students = await query<{
    course_id: string
    student_id: string
    student_no: string | null
    name: string
    cohort: string
    enrolled_at: string
    handed_in: number
    attempted: number
    lectures_completed: number
  }>(
    db,
    `SELECT e.course_id, s.id AS student_id, s.student_no, s.name, s.cohort, e.enrolled_at,
            (SELECT COUNT(DISTINCT x.assignment_id) FROM assignment_submissions x JOIN assignments a ON a.id = x.assignment_id
              WHERE a.course_id = e.course_id AND a.published_at IS NOT NULL AND x.student_user_id = s.id AND x.status = 'SUBMITTED') AS handed_in,
            (SELECT COUNT(DISTINCT t.quiz_id) FROM quiz_attempts t JOIN quizzes z ON z.id = t.quiz_id
              WHERE z.course_id = e.course_id AND z.published_at IS NOT NULL AND t.student_id = s.id AND t.status = 'SUBMITTED') AS attempted,
            (SELECT COUNT(*) FROM lecture_progress p JOIN lessons l ON l.id = p.lesson_id
              WHERE l.course_id = e.course_id AND l.status = 'PUBLISHED' AND l.chapter_id IS NOT NULL AND p.student_id = s.id AND p.completed_at IS NOT NULL) AS lectures_completed
       FROM course_enrolments e JOIN courses c ON c.id = e.course_id JOIN students s ON s.id = e.student_id
      WHERE c.instructor_id = ?1 AND e.status = 'ACTIVE'
      ORDER BY s.name COLLATE NOCASE`,
    teacherId,
  )
  const attendance = await rosterAttendance(
    db,
    courses.map((c) => c.id),
  )
  return {
    courses: courses.map((c) => ({
      courseId: c.id,
      title: c.title,
      status: c.status,
      assignmentsSet: c.assignments_set,
      quizzesSet: c.quizzes_set,
      lecturesPublished: c.lectures_published,
      students: students
        .filter((s) => s.course_id === c.id)
        .map(
          (s): RosterStudentDTO => ({
            studentId: s.student_id,
            studentNo: s.student_no,
            name: s.name,
            cohort: s.cohort,
            enrolledAt: s.enrolled_at,
            assignmentsHandedIn: s.handed_in,
            quizzesAttempted: s.attempted,
            attendancePercent: attendance.get(`${s.course_id}|${s.student_id}`) ?? null,
            lecturesCompleted: s.lectures_completed,
          }),
        ),
    })),
  }
}

/* ------------------------------ student ---------------------------------- */

export async function coursesForStudent(db: Db, studentId: string): Promise<StudentCoursesDTO> {
  const rows = await query<{
    id: string
    title: string
    summary: string
    category: string
    level: CourseLevel
    status: CourseStatus
    instructor_name: string
    enrolled_at: string
  }>(
    db,
    `SELECT c.id, c.title, c.summary, c.category, c.level, c.status, t.name AS instructor_name, e.enrolled_at
       FROM course_enrolments e JOIN courses c ON c.id = e.course_id JOIN teachers t ON t.id = c.instructor_id
      WHERE e.student_id = ?1 AND e.status = 'ACTIVE' AND c.status <> 'ARCHIVED'
      ORDER BY c.title COLLATE NOCASE`,
    studentId,
  )
  const published = rows.filter((r) => r.status === 'PUBLISHED')
  // The same lists the Assignments and Quizzes pages show, so the counts can never disagree with them.
  const [assignments, quizzes, lectures] = await Promise.all([
    published.length ? assignmentsForStudent(db, studentId) : [],
    published.length ? quizzesForStudent(db, studentId) : [],
    lectureCountsFor(
      db,
      studentId,
      published.map((r) => r.id),
    ),
  ])
  const items: StudentCourseDTO[] = published.map((r) => ({
    courseId: r.id,
    title: r.title,
    summary: r.summary,
    category: r.category,
    level: r.level,
    instructorName: r.instructor_name,
    enrolledAt: r.enrolled_at,
    openAssignments: assignments.filter((a) => a.courseId === r.id && a.status === 'OPEN').length,
    openQuizzes: quizzes.filter((q) => q.courseId === r.id && q.status === 'OPEN').length,
    lectures: lectures.get(r.id) ?? { completed: 0, total: 0 },
  }))
  return { items, preparingCount: rows.length - published.length }
}
