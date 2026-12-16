/*
  Results tables (M10): every student on a course against every published
  quiz and assignment.

  - A quiz cell is the student's best released attempt, as a percentage of
    that attempt's own maximum. Until there is one it says why: still being
    marked, held back by the release rule, in progress, or not taken.
  - An assignment cell is the latest published mark. Until there is one it
    says the work is waiting for a mark, in progress, or not handed in.
  - The averages are plain means of the cells that have a result. There is no
    weighted or overall course grade: that is the academy's policy to set, and
    FADEC does not invent one.

  The caller decides who may read a course (teacher of the course, or the
  office); the student view reads only that student's own enrolments.
*/
import type { CourseResultsDTO, ResultCellDTO, ResultColumnDTO, ResultRowDTO, StudentResultsDTO } from '../contracts/quizzes'
import { placeholders, query, queryOne, type Db } from '../teacher/sql'
import { isReleased, sweepExpired } from '../teacher/quizzes'

type QuizCol = {
  id: string
  course_id: string
  title: string
  subject_name: string | null
  pass_percent: number
  release_policy: 'IMMEDIATE' | 'AFTER_CLOSE' | 'MANUAL'
  released_at: string | null
  published_at: string | null
  status: string
  opens_at: string
  closes_at: string
}
type AssignmentCol = { id: string; course_id: string; title: string; max_score: number }
type AttemptLite = { quiz_id: string; student_id: string; status: string; score: number | null; max_score: number; needs_marking: number }
type SubmissionLite = { assignment_id: string; student_id: string; status: string; score: number | null; published_at: string | null; submitted_at: string }

const percentOf = (score: number, max: number) => (max > 0 ? Math.round((score / max) * 100) : 0)
const mean = (values: number[]) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null)

export function quizCell(quiz: QuizCol, attempts: AttemptLite[], now = Date.now()): ResultCellDTO {
  const submitted = attempts.filter((a) => a.status === 'SUBMITTED')
  const marked = submitted.filter((a) => a.needs_marking === 0 && a.score !== null)
  const base = { score: null, maxScore: null, percent: null, passed: null, attempts: submitted.length }
  if (marked.length && isReleased(quiz, now)) {
    const best = marked.reduce((a, b) => (percentOf(b.score ?? 0, b.max_score) > percentOf(a.score ?? 0, a.max_score) ? b : a))
    const percent = percentOf(best.score ?? 0, best.max_score)
    const exact = best.max_score > 0 ? ((best.score ?? 0) / best.max_score) * 100 : 0
    return { state: 'RESULT', score: best.score, maxScore: best.max_score, percent, passed: exact >= quiz.pass_percent, attempts: submitted.length }
  }
  if (submitted.some((a) => a.needs_marking > 0)) return { ...base, state: 'MARKING' }
  if (submitted.length) return { ...base, state: 'NOT_RELEASED' }
  if (attempts.some((a) => a.status === 'IN_PROGRESS')) return { ...base, state: 'IN_PROGRESS' }
  return { ...base, state: 'NOT_TAKEN' }
}

export function assignmentCell(assignment: AssignmentCol, subs: SubmissionLite[]): ResultCellDTO {
  const handedIn = subs.filter((s) => s.status === 'SUBMITTED')
  const base = { score: null, maxScore: null, percent: null, passed: null, attempts: handedIn.length }
  const published = handedIn.filter((s) => s.published_at && s.score !== null).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
  if (published.length) {
    const latest = published[0]
    return { state: 'RESULT', score: latest.score, maxScore: assignment.max_score, percent: percentOf(latest.score ?? 0, assignment.max_score), passed: null, attempts: handedIn.length }
  }
  if (handedIn.length) return { ...base, state: 'MARKING' }
  if (subs.some((s) => s.status === 'IN_PROGRESS')) return { ...base, state: 'IN_PROGRESS' }
  return { ...base, state: 'NOT_TAKEN' }
}

async function columnsFor(db: Db, courseIds: string[]) {
  const ids = placeholders(courseIds.length)
  const [quizzes, assignments] = await Promise.all([
    query<QuizCol>(
      db,
      `SELECT z.id, z.course_id, z.title, z.pass_percent, z.release_policy, z.released_at, z.published_at, z.status, z.opens_at, z.closes_at,
              (SELECT sj.name FROM subjects sj WHERE sj.id = z.subject_id) AS subject_name
         FROM quizzes z WHERE z.course_id IN (${ids}) AND z.published_at IS NOT NULL ORDER BY z.closes_at, z.id`,
      ...courseIds,
    ),
    query<AssignmentCol>(
      db,
      `SELECT a.id, a.course_id, a.title, a.max_score FROM assignments a WHERE a.course_id IN (${ids}) AND a.published_at IS NOT NULL ORDER BY a.due_at, a.id`,
      ...courseIds,
    ),
  ])
  return { quizzes, assignments }
}

async function recordsFor(db: Db, quizIds: string[], assignmentIds: string[], studentId: string | null) {
  const [attempts, submissions] = await Promise.all([
    quizIds.length
      ? query<AttemptLite>(
          db,
          `SELECT quiz_id, student_id, status, score, max_score, needs_marking FROM quiz_attempts WHERE quiz_id IN (${placeholders(quizIds.length)}) ${studentId ? 'AND student_id = ?' : ''}`,
          ...quizIds,
          ...(studentId ? [studentId] : []),
        )
      : [],
    assignmentIds.length
      ? query<SubmissionLite>(
          db,
          `SELECT assignment_id, student_user_id AS student_id, status, score, published_at, submitted_at FROM assignment_submissions
            WHERE assignment_id IN (${placeholders(assignmentIds.length)}) ${studentId ? 'AND student_user_id = ?' : ''}`,
          ...assignmentIds,
          ...(studentId ? [studentId] : []),
        )
      : [],
  ])
  return { attempts, submissions }
}

/** The whole table for one course. Null when the course does not exist. */
export async function courseResults(db: Db, courseId: string, now = Date.now()): Promise<CourseResultsDTO | null> {
  const course = await queryOne<{ id: string; title: string }>(db, `SELECT id, title FROM courses WHERE id = ?1`, courseId)
  if (!course) return null
  const { quizzes, assignments } = await columnsFor(db, [courseId])
  for (const quiz of quizzes) await sweepExpired(db, { quizId: quiz.id }, now)

  const [students, records] = await Promise.all([
    query<{ id: string; name: string; student_no: string | null }>(
      db,
      `SELECT s.id, s.name, s.student_no FROM course_enrolments e JOIN students s ON s.id = e.student_id
        WHERE e.course_id = ?1 AND e.status = 'ACTIVE' ORDER BY s.name, s.id`,
      courseId,
    ),
    recordsFor(
      db,
      quizzes.map((q) => q.id),
      assignments.map((a) => a.id),
      null,
    ),
  ])

  const rows: ResultRowDTO[] = students.map((student) => {
    const cells: Record<string, ResultCellDTO> = {}
    for (const quiz of quizzes) cells[quiz.id] = quizCell(quiz, records.attempts.filter((a) => a.quiz_id === quiz.id && a.student_id === student.id), now)
    for (const assignment of assignments) cells[assignment.id] = assignmentCell(assignment, records.submissions.filter((s) => s.assignment_id === assignment.id && s.student_id === student.id))
    const resultPercents = (ids: string[]) => ids.map((id) => cells[id]).filter((c) => c.state === 'RESULT' && c.percent !== null).map((c) => c.percent as number)
    return {
      studentId: student.id,
      studentName: student.name,
      studentNumber: student.student_no,
      cells,
      quizAverage: mean(resultPercents(quizzes.map((q) => q.id))),
      assignmentAverage: mean(resultPercents(assignments.map((a) => a.id))),
    }
  })

  const column = (id: string, base: Omit<ResultColumnDTO, 'averagePercent' | 'resultCount' | 'id'>): ResultColumnDTO => {
    const results = rows.map((r) => r.cells[id]).filter((c) => c.state === 'RESULT' && c.percent !== null)
    return { id, ...base, averagePercent: mean(results.map((c) => c.percent as number)), resultCount: results.length }
  }
  return {
    courseId: course.id,
    courseTitle: course.title,
    columns: [
      ...quizzes.map((q) => column(q.id, { kind: 'QUIZ', title: q.title, subjectName: q.subject_name, passPercent: q.pass_percent })),
      ...assignments.map((a) => column(a.id, { kind: 'ASSIGNMENT', title: a.title, subjectName: null, passPercent: null })),
    ],
    rows,
  }
}

const CELL_TEXT: Record<ResultCellDTO['state'], string> = {
  RESULT: '',
  NOT_TAKEN: 'Not taken',
  IN_PROGRESS: 'In progress',
  MARKING: 'Being marked',
  NOT_RELEASED: 'Not released',
}

/** One CSV field, quoted when needed, with formula-looking text defused for spreadsheet apps. */
function field(value: string | number | null): string {
  let text = value === null ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** The table as CSV: a percentage per result, the state in words otherwise. */
export function resultsCsv(results: CourseResultsDTO): string {
  const header = ['Student', 'Student number', ...results.columns.map((c) => `${c.kind === 'QUIZ' ? 'Quiz' : 'Assignment'}: ${c.title} (%)`), 'Quiz average (%)', 'Assignment average (%)']
  const lines = [header.map(field).join(',')]
  for (const row of results.rows) {
    lines.push(
      [
        row.studentName,
        row.studentNumber,
        ...results.columns.map((c) => {
          const cell = row.cells[c.id]
          return cell.state === 'RESULT' ? cell.percent : CELL_TEXT[cell.state]
        }),
        row.quizAverage,
        row.assignmentAverage,
      ]
        .map(field)
        .join(','),
    )
  }
  return lines.join('\r\n') + '\r\n'
}

/** Every course the student is actively enrolled on, with their own cells only. */
export async function studentResults(db: Db, studentId: string, now = Date.now()): Promise<StudentResultsDTO> {
  await sweepExpired(db, { studentId }, now)
  const courses = await query<{ id: string; title: string }>(
    db,
    `SELECT c.id, c.title FROM course_enrolments e JOIN courses c ON c.id = e.course_id
      WHERE e.student_id = ?1 AND e.status = 'ACTIVE' AND c.status <> 'ARCHIVED' ORDER BY c.position, c.title`,
    studentId,
  )
  if (!courses.length) return { courses: [] }
  const { quizzes, assignments } = await columnsFor(
    db,
    courses.map((c) => c.id),
  )
  const records = await recordsFor(
    db,
    quizzes.map((q) => q.id),
    assignments.map((a) => a.id),
    studentId,
  )
  return {
    courses: courses.map((course) => {
      const items = [
        ...quizzes
          .filter((q) => q.course_id === course.id)
          .map((q) => ({
            id: q.id,
            kind: 'QUIZ' as const,
            title: q.title,
            subjectName: q.subject_name,
            cell: quizCell(q, records.attempts.filter((a) => a.quiz_id === q.id), now),
            href: `/learn/quizzes/${q.id}`,
          })),
        ...assignments
          .filter((a) => a.course_id === course.id)
          .map((a) => ({
            id: a.id,
            kind: 'ASSIGNMENT' as const,
            title: a.title,
            subjectName: null,
            cell: assignmentCell(a, records.submissions.filter((s) => s.assignment_id === a.id)),
            href: `/learn/assignments/${a.id}`,
          })),
      ]
      const percents = (kind: 'QUIZ' | 'ASSIGNMENT') => items.filter((i) => i.kind === kind && i.cell.state === 'RESULT').map((i) => i.cell.percent as number)
      return { courseId: course.id, courseTitle: course.title, quizAverage: mean(percents('QUIZ')), assignmentAverage: mean(percents('ASSIGNMENT')), items }
    }),
  }
}
