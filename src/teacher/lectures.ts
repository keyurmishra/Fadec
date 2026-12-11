/*
  Lecture state: everything that hangs off one lecture rather than off the
  course tree. The curriculum module owns ordering and the module → chapter →
  lecture structure; this one owns notes, resources, availability windows
  and publish state.

  A lecture is a row in `lessons`. The fields the builder edits live in that
  same row, so a subject syllabus link and the course curriculum always read one
  record rather than two copies.

  Progress comes from lecture_progress, which only the student portal writes:
  how many enrolled students opened the lecture and how many marked it
  complete. FADEC cannot see inside an embedded video, so there is no watch
  time. (Before M5 these figures were null, and earlier still they were
  generated from a hash of the lecture id, which looked like data and was not.)
*/
import type { CourseStatus } from '../contracts/catalog'
import type {
  LectureAvailabilityStatus,
  LectureResourceDTO,
  TeacherLectureDetailDTO,
  TeacherLectureSummaryDTO,
  TeacherLectureValidationDTO,
} from '../contracts/teaching'
import { setLessonStatus } from './curriculum'
import { execute, newId, nowIso, query, queryOne, type Db } from './sql'
import { videoFor } from './video'

type LectureRow = {
  id: string
  course_id: string
  section_id: string
  chapter_id: string | null
  title: string
  kind: 'VIDEO' | 'TEXT'
  position: number
  estimated_minutes: number
  status: 'DRAFT' | 'PUBLISHED'
  media_status: 'READY' | 'PROCESSING' | 'NONE'
  is_preview: number
  body: string | null
  video_url: string | null
  available_from: string | null
  available_until: string | null
  published_at: string | null
  created_at: string
  updated_at: string
  section_title: string
  chapter_title: string | null
  course_title: string
  course_status: CourseStatus
  enrolled_count: number
  instructor_id: string
  resource_count: number
  opened_count: number
  completed_count: number
}

/* Progress counts only students actively enrolled now, so a withdrawal drops out of both. */
const SELECT_LECTURE = `
  SELECT l.*, s.title AS section_title, ch.title AS chapter_title,
         c.title AS course_title, c.status AS course_status,
         (SELECT COUNT(*) FROM course_enrolments e WHERE e.course_id = c.id AND e.status = 'ACTIVE') AS enrolled_count,
         c.instructor_id AS instructor_id,
         (SELECT COUNT(*) FROM lesson_resources r WHERE r.lesson_id = l.id) AS resource_count,
         (SELECT COUNT(*) FROM lecture_progress p JOIN course_enrolments e ON e.student_id = p.student_id AND e.course_id = l.course_id AND e.status = 'ACTIVE'
           WHERE p.lesson_id = l.id) AS opened_count,
         (SELECT COUNT(*) FROM lecture_progress p JOIN course_enrolments e ON e.student_id = p.student_id AND e.course_id = l.course_id AND e.status = 'ACTIVE'
           WHERE p.lesson_id = l.id AND p.completed_at IS NOT NULL) AS completed_count
  FROM lessons l
  JOIN curriculum_sections s ON s.id = l.section_id
  JOIN courses c ON c.id = l.course_id
  LEFT JOIN curriculum_chapters ch ON ch.id = l.chapter_id`

type ResourceRow = {
  id: string
  title: string
  kind: LectureResourceDTO['kind']
  external_url: string | null
  size_bytes: number | null
  added_at: string
}

export async function resourcesFor(db: Db, lectureId: string): Promise<LectureResourceDTO[]> {
  const rows = await query<ResourceRow>(db, `SELECT id, title, kind, external_url, size_bytes, added_at FROM lesson_resources WHERE lesson_id = ?1 ORDER BY position, id`, lectureId)
  return rows.map((row) => ({ id: row.id, title: row.title, kind: row.kind, externalUrl: row.external_url, sizeBytes: row.size_bytes, addedAt: row.added_at }))
}

function availabilityStatus(row: LectureRow): LectureAvailabilityStatus {
  const now = Date.now()
  if (row.available_from && Date.parse(row.available_from) > now) return 'SCHEDULED'
  if (row.available_until && Date.parse(row.available_until) <= now) return 'EXPIRED'
  return 'IMMEDIATE'
}

function validationFor(row: LectureRow, body: string | null): TeacherLectureValidationDTO {
  const titled = row.title.trim().length >= 2
  const timed = Number.isInteger(row.estimated_minutes) && row.estimated_minutes >= 1 && row.estimated_minutes <= 600
  // `detail` explains an unmet requirement, so it is only sent when it blocks.
  const requirements: TeacherLectureValidationDTO['requirements'] = [
    { key: 'title', label: 'Lecture title', satisfied: titled, detail: titled ? undefined : 'Give the lecture a title.' },
    { key: 'duration', label: 'Estimated duration', satisfied: timed, detail: timed ? undefined : 'Set a duration between 1 and 600 minutes.' },
  ]

  if (row.kind === 'VIDEO') {
    const ready = hasVideo(row)
    requirements.push({
      key: 'mediaReady',
      label: 'Video link added',
      satisfied: ready,
      detail: ready ? undefined : 'Add a link to the video on YouTube, Vimeo, Google Drive or another https address.',
    })
  } else {
    const written = (body ?? '').trim().length >= 40
    requirements.push({
      key: 'notes',
      label: 'Lecture notes written',
      satisfied: written,
      detail: written ? undefined : 'Write at least 40 characters of notes.',
    })
  }

  return { canPublish: requirements.every((r) => r.satisfied), requirements }
}

/** A video lecture has something to play: a saved link, or (seed data only) media marked ready. */
const hasVideo = (row: Pick<LectureRow, 'video_url' | 'media_status'>) => !!row.video_url || row.media_status === 'READY'

const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null)

/** TEXT lectures default to an empty draft rather than null, as the builder expects. */
const bodyOf = (row: LectureRow) => (row.kind === 'TEXT' ? (row.body ?? '') : row.body)

function toSummary(row: LectureRow): TeacherLectureSummaryDTO {
  return {
    id: row.id,
    courseId: row.course_id,
    courseTitle: row.course_title,
    sectionTitle: row.section_title,
    chapterTitle: row.chapter_title ?? '',
    title: row.title,
    kind: row.kind,
    estimatedMinutes: row.estimated_minutes,
    status: row.status,
    mediaStatus: row.media_status,
    videoKind: videoFor(row.video_url)?.kind ?? null,
    isPreview: !!row.is_preview,
    resourceCount: row.resource_count,
    completionPercent: percent(row.completed_count, row.enrolled_count),
    availabilityStatus: availabilityStatus(row),
    updatedAt: row.updated_at,
  }
}

async function buildDetail(db: Db, row: LectureRow): Promise<TeacherLectureDetailDTO> {
  const [resources] = await Promise.all([resourcesFor(db, row.id)])
  const availability = availabilityStatus(row)
  const body = bodyOf(row)

  return {
    ...toSummary(row),
    resourceCount: resources.length,
    sectionId: row.section_id,
    chapterId: row.chapter_id,
    position: row.position,
    body,
    resources,
    availability: { availableFrom: row.available_from, availableUntil: row.available_until, status: availability },
    progress: {
      enrolled: row.enrolled_count,
      opened: row.opened_count,
      completed: row.completed_count,
      completionPercent: percent(row.completed_count, row.enrolled_count),
    },
    videoUrl: row.video_url,
    video: videoFor(row.video_url),
    courseStatus: row.course_status,
    media: row.media_status === 'READY' ? { assetId: `asset-${row.id}`, durationSeconds: row.estimated_minutes * 60 } : null,
    publish: validationFor(row, body),
    createdAt: row.created_at,
  }
}

/** Every lecture across this teacher's courses, in curriculum order. */
export async function lecturesForTeacher(db: Db, teacherId: string): Promise<TeacherLectureSummaryDTO[]> {
  const rows = await query<LectureRow>(
    db,
    `${SELECT_LECTURE}
     WHERE c.instructor_id = ?1 AND l.chapter_id IS NOT NULL
     ORDER BY s.position, ch.position, l.position, l.id`,
    teacherId,
  )
  return rows.map((row) => toSummary(row))
}

export async function lectureDetail(db: Db, teacherId: string, lectureId: string): Promise<TeacherLectureDetailDTO | null> {
  const row = await queryOne<LectureRow>(db, `${SELECT_LECTURE} WHERE l.id = ?1`, lectureId)
  if (!row || row.instructor_id !== teacherId) return null
  return buildDetail(db, row)
}

/** What a student catalogue may show of one lecture. Publication is the only gate. */
export type PublishedLecture = {
  id: string
  courseId: string
  courseTitle: string
  title: string
  kind: 'VIDEO' | 'TEXT'
  estimatedMinutes: number
  resources: LectureResourceDTO[]
}

/**
 * A lecture as the student syllabus sees it, or null when it is not published.
 * There is no teacher scope here: a student is not the author, so the draft
 * state of the parent course is irrelevant to whether the lecture itself is live.
 */
export async function publishedLecture(db: Db, lectureId: string): Promise<PublishedLecture | null> {
  const row = await queryOne<LectureRow>(db, `${SELECT_LECTURE} WHERE l.id = ?1 AND l.status = 'PUBLISHED' AND l.chapter_id IS NOT NULL`, lectureId)
  if (!row) return null
  const resources = await resourcesFor(db, lectureId)
  return {
    id: row.id,
    courseId: row.course_id,
    courseTitle: row.course_title,
    title: row.title,
    kind: row.kind,
    estimatedMinutes: row.estimated_minutes,
    // Students can only open links. A hosted file has no download route until
    // the media pipeline exists, so it is left out rather than shown dead.
    resources: resources.filter((r) => !!r.externalUrl),
  }
}

export type LecturePatch = {
  title?: string
  estimatedMinutes?: number
  isPreview?: boolean
  body?: string | null
  /** Already checked by checkVideoLink; null clears it. */
  videoUrl?: string | null
  availableFrom?: string | null
  availableUntil?: string | null
}

async function ownedLecture(db: Db, teacherId: string, lectureId: string) {
  return queryOne<{ id: string; course_id: string }>(
    db,
    `SELECT l.id, l.course_id FROM lessons l JOIN courses c ON c.id = l.course_id WHERE l.id = ?1 AND c.instructor_id = ?2`,
    lectureId,
    teacherId,
  )
}

export async function applyLecturePatch(db: Db, teacherId: string, lectureId: string, patch: LecturePatch): Promise<TeacherLectureDetailDTO | null> {
  const owned = await ownedLecture(db, teacherId, lectureId)
  if (!owned) return null

  const sets: string[] = []
  const params: unknown[] = []
  const push = (column: string, value: unknown) => {
    sets.push(`${column} = ?${params.length + 1}`)
    params.push(value)
  }

  if (patch.title !== undefined) push('title', patch.title)
  if (patch.estimatedMinutes !== undefined) push('estimated_minutes', patch.estimatedMinutes)
  if (patch.isPreview !== undefined) push('is_preview', patch.isPreview ? 1 : 0)
  if (patch.body !== undefined) push('body', patch.body)
  if (patch.videoUrl !== undefined) push('video_url', patch.videoUrl)
  if (patch.availableFrom !== undefined) push('available_from', patch.availableFrom)
  if (patch.availableUntil !== undefined) push('available_until', patch.availableUntil)
  if (sets.length) {
    push('updated_at', nowIso())
    await execute(db, `UPDATE lessons SET ${sets.join(', ')} WHERE id = ?${params.length + 1}`, ...params, lectureId)
  }

  return lectureDetail(db, teacherId, lectureId)
}

export async function setLectureStatus(db: Db, teacherId: string, lectureId: string, status: 'DRAFT' | 'PUBLISHED'): Promise<TeacherLectureDetailDTO | null> {
  const owned = await ownedLecture(db, teacherId, lectureId)
  if (!owned) return null
  if (!(await setLessonStatus(db, owned.course_id, lectureId, status))) return null
  return lectureDetail(db, teacherId, lectureId)
}

export async function addLectureResource(
  db: Db,
  teacherId: string,
  lectureId: string,
  input: { title: string; kind: LectureResourceDTO['kind']; externalUrl: string; sizeBytes: number | null },
): Promise<TeacherLectureDetailDTO | null> {
  const owned = await ownedLecture(db, teacherId, lectureId)
  if (!owned) return null

  const next = await queryOne<{ position: number }>(db, `SELECT COALESCE(MAX(position), -1) + 1 AS position FROM lesson_resources WHERE lesson_id = ?1`, lectureId)
  const now = nowIso()
  await execute(
    db,
    `INSERT INTO lesson_resources (id, lesson_id, title, kind, external_url, size_bytes, position, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    newId(`res-${lectureId}`),
    lectureId,
    input.title,
    input.kind,
    input.externalUrl,
    input.sizeBytes,
    next?.position ?? 0,
    now,
  )
  await execute(db, `UPDATE lessons SET updated_at = ?1 WHERE id = ?2`, now, lectureId)
  return lectureDetail(db, teacherId, lectureId)
}

export async function removeLectureResource(db: Db, teacherId: string, lectureId: string, resourceId: string): Promise<TeacherLectureDetailDTO | null> {
  const owned = await ownedLecture(db, teacherId, lectureId)
  if (!owned) return null

  const removed = await execute(db, `DELETE FROM lesson_resources WHERE id = ?1 AND lesson_id = ?2`, resourceId, lectureId)
  if (!removed) return null
  await execute(db, `UPDATE lessons SET updated_at = ?1 WHERE id = ?2`, nowIso(), lectureId)
  return lectureDetail(db, teacherId, lectureId)
}
