/*
  Monthly progress (M6): the figures behind every progress chart.

  Each month is a UTC calendar month. Every figure is read from stored
  records, and a month with no records answers null, never zero, so a chart
  shows a gap rather than a made-up dip:

  - attendance: (Present + Late) / (Present + Late + Absent) over held
    sessions with a register that started that month;
  - assignments: the average published mark, as % of the maximum, by the
    month the work was handed in (unpublished marks are never counted);
  - quizzes: the average released score, %, by the month it was submitted
    (attempts still being marked, or held back until the quiz closes, are left out);
  - lectures completed: how many lectures were marked complete that month.
*/
import type { AttendanceSummaryDTO, MonthlyFigureDTO, MonthlyPointDTO, PerformanceDTO } from '../contracts/attendance'
import { percentOf, summary } from './attendance'
import { placeholders, query, type Db } from '../teacher/sql'

export const PERFORMANCE_MONTHS = 6

/** "2026-07" … "2026-12", oldest first, ending with the current UTC month. */
export function monthsEnding(now: Date, count = PERFORMANCE_MONTHS): string[] {
  const out: string[] = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

type Scope = { courseIds: string[]; studentId?: string | null }
type Labels = PerformanceDTO['scope']

const empty = (): MonthlyFigureDTO => ({ value: null, count: 0 })

export async function performance(db: Db, scope: Scope, labels: Labels, now = new Date()): Promise<PerformanceDTO> {
  const months = monthsEnding(now)
  const from = `${months[0]}-01T00:00:00.000Z`
  const points: MonthlyPointDTO[] = months.map((month) => ({ month, attendance: empty(), assignments: empty(), quizzes: empty(), lecturesCompleted: 0 }))
  const totals = { attendance: { present: 0, late: 0, absent: 0, excused: 0 }, assignments: { sum: 0, n: 0 }, quizzes: { sum: 0, n: 0 }, lecturesCompleted: 0 }
  const result = (): PerformanceDTO => ({
    scope: labels,
    months: points,
    totals: {
      attendance: summary(totals.attendance) as AttendanceSummaryDTO,
      assignments: { value: totals.assignments.n ? Math.round(totals.assignments.sum / totals.assignments.n) : null, count: totals.assignments.n },
      quizzes: { value: totals.quizzes.n ? Math.round(totals.quizzes.sum / totals.quizzes.n) : null, count: totals.quizzes.n },
      lecturesCompleted: totals.lecturesCompleted,
    },
  })
  if (!scope.courseIds.length) return result()

  const ids = scope.courseIds
  const inCourses = placeholders(ids.length)
  const student = scope.studentId ?? null
  const nowIso = now.toISOString()

  const [attendance, assignments, quizzes, lectures] = await Promise.all([
    query<{ month: string; present: number; late: number; absent: number; excused: number }>(
      db,
      `SELECT substr(s.starts_at, 1, 7) AS month,
              SUM(m.status = 'PRESENT') AS present, SUM(m.status = 'LATE') AS late,
              SUM(m.status = 'ABSENT') AS absent, SUM(m.status = 'EXCUSED') AS excused
         FROM attendance_marks m JOIN class_sessions s ON s.id = m.session_id
        WHERE s.status = 'SCHEDULED' AND s.register_taken_at IS NOT NULL AND s.starts_at >= ? AND s.starts_at <= ?
          AND s.course_id IN (${inCourses}) ${student ? 'AND m.student_id = ?' : ''}
        GROUP BY month`,
      from,
      nowIso,
      ...ids,
      ...(student ? [student] : []),
    ),
    query<{ month: string; total: number; n: number }>(
      db,
      `SELECT substr(x.submitted_at, 1, 7) AS month, SUM(100.0 * x.score / a.max_score) AS total, COUNT(*) AS n
         FROM assignment_submissions x JOIN assignments a ON a.id = x.assignment_id
        WHERE x.published_at IS NOT NULL AND x.score IS NOT NULL AND a.max_score > 0 AND a.published_at IS NOT NULL
          AND x.submitted_at >= ? AND a.course_id IN (${inCourses}) ${student ? 'AND x.student_user_id = ?' : ''}
        GROUP BY month`,
      from,
      ...ids,
      ...(student ? [student] : []),
    ),
    query<{ month: string; total: number; n: number }>(
      db,
      `SELECT substr(t.submitted_at, 1, 7) AS month, SUM(100.0 * t.score / t.max_score) AS total, COUNT(*) AS n
         FROM quiz_attempts t JOIN quizzes z ON z.id = t.quiz_id
        WHERE t.status = 'SUBMITTED' AND t.score IS NOT NULL AND t.max_score > 0 AND t.needs_marking = 0 AND z.published_at IS NOT NULL
          AND (z.release_policy <> 'AFTER_CLOSE' OR z.status = 'CLOSED' OR z.closes_at <= ?)
          AND t.submitted_at >= ? AND z.course_id IN (${inCourses}) ${student ? 'AND t.student_id = ?' : ''}
        GROUP BY month`,
      nowIso,
      from,
      ...ids,
      ...(student ? [student] : []),
    ),
    query<{ month: string; n: number }>(
      db,
      `SELECT substr(p.completed_at, 1, 7) AS month, COUNT(*) AS n
         FROM lecture_progress p JOIN lessons l ON l.id = p.lesson_id
        WHERE p.completed_at IS NOT NULL AND p.completed_at >= ? AND l.status = 'PUBLISHED' AND l.chapter_id IS NOT NULL
          AND l.course_id IN (${inCourses}) ${student ? 'AND p.student_id = ?' : ''}
        GROUP BY month`,
      from,
      ...ids,
      ...(student ? [student] : []),
    ),
  ])

  const at = new Map(points.map((p) => [p.month, p]))
  for (const r of attendance) {
    const p = at.get(r.month)
    if (!p) continue
    p.attendance = { value: percentOf(r.present, r.late, r.absent), count: r.present + r.late + r.absent }
    totals.attendance.present += r.present
    totals.attendance.late += r.late
    totals.attendance.absent += r.absent
    totals.attendance.excused += r.excused
  }
  for (const r of assignments) {
    const p = at.get(r.month)
    if (!p) continue
    p.assignments = { value: Math.round(r.total / r.n), count: r.n }
    totals.assignments.sum += r.total
    totals.assignments.n += r.n
  }
  for (const r of quizzes) {
    const p = at.get(r.month)
    if (!p) continue
    p.quizzes = { value: Math.round(r.total / r.n), count: r.n }
    totals.quizzes.sum += r.total
    totals.quizzes.n += r.n
  }
  for (const r of lectures) {
    const p = at.get(r.month)
    if (!p) continue
    p.lecturesCompleted = r.n
    totals.lecturesCompleted += r.n
  }
  return result()
}
