/*
  Lectures in the student portal (M5): a course outline, one lecture, and the
  student's own progress.

  Every function takes the student id from the signed session, never from the
  client, and every read joins the student's active enrolment on a published
  course. Anything else (a draft lecture, a course the student was withdrawn
  from, an archived or unpublished course, another student's course) comes
  back as null, which the routes answer as 404.

  Published lectures outside their availability window are listed with their
  dates, but their notes, video and links are only served while they are open.
*/
import type { LectureResourceDTO } from '../contracts/teaching'
import type {
  LectureCompleteResultDTO,
  LectureProgressCountDTO,
  StudentCourseOutlineDTO,
  StudentLectureAvailability,
  StudentLectureDTO,
  StudentOutlineLectureDTO,
} from '../contracts/lectures'
import { resourcesFor } from '../teacher/lectures'
import { execute, nowIso, placeholders, query, queryOne, type Db } from '../teacher/sql'
import { videoFor } from '../teacher/video'

/** A lecture students may see: published and placed in a chapter. */
const LIVE = `l.status = 'PUBLISHED' AND l.chapter_id IS NOT NULL`

type CourseRow = { id: string; title: string; summary: string; instructor_name: string }

/** The course, only if the student is actively enrolled on it and it is published. */
async function enrolledCourse(db: Db, studentId: string, courseId: string): Promise<CourseRow | null> {
  return queryOne<CourseRow>(
    db,
    `SELECT c.id, c.title, c.summary, t.name AS instructor_name
       FROM course_enrolments e JOIN courses c ON c.id = e.course_id JOIN teachers t ON t.id = c.instructor_id
      WHERE e.student_id = ?1 AND e.course_id = ?2 AND e.status = 'ACTIVE' AND c.status = 'PUBLISHED'`,
    studentId,
    courseId,
  )
}

type OutlineRow = {
  id: string
  title: string
  kind: 'VIDEO' | 'TEXT'
  estimated_minutes: number
  available_from: string | null
  available_until: string | null
  section_id: string
  section_title: string
  chapter_id: string
  chapter_title: string
  completed_at: string | null
}

/** Live lectures on one course in the teacher's order, with this student's completion. */
async function outlineRows(db: Db, studentId: string, courseId: string): Promise<OutlineRow[]> {
  return query<OutlineRow>(
    db,
    `SELECT l.id, l.title, l.kind, l.estimated_minutes, l.available_from, l.available_until,
            s.id AS section_id, s.title AS section_title, ch.id AS chapter_id, ch.title AS chapter_title,
            p.completed_at
       FROM lessons l
       JOIN curriculum_sections s ON s.id = l.section_id
       JOIN curriculum_chapters ch ON ch.id = l.chapter_id
       LEFT JOIN lecture_progress p ON p.lesson_id = l.id AND p.student_id = ?2
      WHERE l.course_id = ?1 AND ${LIVE}
      ORDER BY s.position, s.id, ch.position, ch.id, l.position, l.id`,
    courseId,
    studentId,
  )
}

function availability(row: { available_from: string | null; available_until: string | null }, now = Date.now()): StudentLectureAvailability {
  if (row.available_from && Date.parse(row.available_from) > now) return 'NOT_YET_OPEN'
  if (row.available_until && Date.parse(row.available_until) <= now) return 'CLOSED'
  return 'OPEN'
}

const countOf = (rows: OutlineRow[]): LectureProgressCountDTO => ({ completed: rows.filter((r) => r.completed_at).length, total: rows.length })

export async function courseOutline(db: Db, studentId: string, courseId: string): Promise<StudentCourseOutlineDTO | null> {
  const course = await enrolledCourse(db, studentId, courseId)
  if (!course) return null
  const rows = await outlineRows(db, studentId, courseId)
  const now = Date.now()

  // Rows arrive in order, so modules and chapters are built as they first appear.
  const modules: StudentCourseOutlineDTO['modules'] = []
  for (const row of rows) {
    let module = modules.at(-1)
    if (!module || module.id !== row.section_id) {
      module = { id: row.section_id, title: row.section_title, chapters: [] }
      modules.push(module)
    }
    let chapter = module.chapters.at(-1)
    if (!chapter || chapter.id !== row.chapter_id) {
      chapter = { id: row.chapter_id, title: row.chapter_title, lectures: [] }
      module.chapters.push(chapter)
    }
    const lecture: StudentOutlineLectureDTO = {
      id: row.id,
      title: row.title,
      kind: row.kind,
      estimatedMinutes: row.estimated_minutes,
      availability: availability(row, now),
      availableFrom: row.available_from,
      availableUntil: row.available_until,
      completed: !!row.completed_at,
    }
    chapter.lectures.push(lecture)
  }

  return { courseId: course.id, title: course.title, summary: course.summary, instructorName: course.instructor_name, progress: countOf(rows), modules }
}

type LectureRow = {
  id: string
  course_id: string
  title: string
  kind: 'VIDEO' | 'TEXT'
  estimated_minutes: number
  body: string | null
  video_url: string | null
  available_from: string | null
  available_until: string | null
  course_title: string
  section_title: string
  chapter_title: string
}

/** One live lecture on a course the student is actively enrolled on, open now. */
async function openLectureRow(db: Db, studentId: string, lectureId: string): Promise<LectureRow | null> {
  const row = await queryOne<LectureRow>(
    db,
    `SELECT l.id, l.course_id, l.title, l.kind, l.estimated_minutes, l.body, l.video_url, l.available_from, l.available_until,
            c.title AS course_title, s.title AS section_title, ch.title AS chapter_title
       FROM lessons l
       JOIN courses c ON c.id = l.course_id
       JOIN course_enrolments e ON e.course_id = c.id AND e.student_id = ?2 AND e.status = 'ACTIVE'
       JOIN curriculum_sections s ON s.id = l.section_id
       JOIN curriculum_chapters ch ON ch.id = l.chapter_id
      WHERE l.id = ?1 AND ${LIVE} AND c.status = 'PUBLISHED'`,
    lectureId,
    studentId,
  )
  if (!row || availability(row) !== 'OPEN') return null
  return row
}

/**
 * Serves an open lecture and records that the student opened it. Returns null
 * for anything the student may not see, so the caller answers 404.
 */
export async function openLecture(db: Db, studentId: string, lectureId: string): Promise<StudentLectureDTO | null> {
  const row = await openLectureRow(db, studentId, lectureId)
  if (!row) return null

  const now = nowIso()
  await execute(
    db,
    `INSERT INTO lecture_progress (student_id, lesson_id, first_opened_at, last_opened_at, completed_at) VALUES (?1, ?2, ?3, ?3, NULL)
     ON CONFLICT (student_id, lesson_id) DO UPDATE SET last_opened_at = excluded.last_opened_at`,
    studentId,
    lectureId,
    now,
  )

  const [progress, resources, rows] = await Promise.all([
    queryOne<{ first_opened_at: string; completed_at: string | null }>(
      db,
      `SELECT first_opened_at, completed_at FROM lecture_progress WHERE student_id = ?1 AND lesson_id = ?2`,
      studentId,
      lectureId,
    ),
    resourcesFor(db, lectureId),
    outlineRows(db, studentId, row.course_id),
  ])

  // Previous and next skip lectures that are not open, so every button leads somewhere.
  const nowMs = Date.now()
  const open = rows.filter((r) => r.id === lectureId || availability(r, nowMs) === 'OPEN')
  const at = open.findIndex((r) => r.id === lectureId)
  const neighbour = (r: OutlineRow | undefined) => (r ? { id: r.id, title: r.title } : null)
  const notes = row.body?.trim() ? row.body : null

  return {
    id: row.id,
    courseId: row.course_id,
    courseTitle: row.course_title,
    moduleTitle: row.section_title,
    chapterTitle: row.chapter_title,
    title: row.title,
    kind: row.kind,
    estimatedMinutes: row.estimated_minutes,
    notes,
    video: videoFor(row.video_url),
    // Hosted files have no download route until media storage exists, so only links are sent.
    resources: resources.filter((r): r is LectureResourceDTO & { externalUrl: string } => !!r.externalUrl),
    availableUntil: row.available_until,
    firstOpenedAt: progress?.first_opened_at ?? now,
    completedAt: progress?.completed_at ?? null,
    previous: at > 0 ? neighbour(open[at - 1]) : null,
    next: at >= 0 ? neighbour(open[at + 1]) : null,
  }
}

/** Marks an open lecture complete, or undoes it. Null when the student may not see it. */
export async function setLectureComplete(db: Db, studentId: string, lectureId: string, completed: boolean): Promise<LectureCompleteResultDTO | null> {
  const row = await openLectureRow(db, studentId, lectureId)
  if (!row) return null

  const now = nowIso()
  // Completing twice keeps the first completion time. Undoing clears it.
  await execute(
    db,
    `INSERT INTO lecture_progress (student_id, lesson_id, first_opened_at, last_opened_at, completed_at) VALUES (?1, ?2, ?3, ?3, CASE WHEN ?4 THEN ?3 END)
     ON CONFLICT (student_id, lesson_id) DO UPDATE SET completed_at = CASE WHEN ?4 THEN COALESCE(completed_at, ?3) END`,
    studentId,
    lectureId,
    now,
    completed ? 1 : 0,
  )
  const [progress, rows] = await Promise.all([
    queryOne<{ completed_at: string | null }>(db, `SELECT completed_at FROM lecture_progress WHERE student_id = ?1 AND lesson_id = ?2`, studentId, lectureId),
    outlineRows(db, studentId, row.course_id),
  ])
  return { completedAt: progress?.completed_at ?? null, progress: countOf(rows) }
}

/** Completed of live lectures per course, for My courses. Courses with no live lectures answer 0 of 0. */
export async function lectureCountsFor(db: Db, studentId: string, courseIds: string[]): Promise<Map<string, LectureProgressCountDTO>> {
  const counts = new Map<string, LectureProgressCountDTO>(courseIds.map((id) => [id, { completed: 0, total: 0 }]))
  if (!courseIds.length) return counts
  const rows = await query<{ course_id: string; total: number; completed: number }>(
    db,
    `SELECT l.course_id, COUNT(*) AS total, COUNT(p.completed_at) AS completed
       FROM lessons l LEFT JOIN lecture_progress p ON p.lesson_id = l.id AND p.student_id = ?
      WHERE ${LIVE} AND l.course_id IN (${placeholders(courseIds.length)})
      GROUP BY l.course_id`,
    studentId,
    ...courseIds,
  )
  for (const r of rows) counts.set(r.course_id, { completed: r.completed, total: r.total })
  return counts
}
