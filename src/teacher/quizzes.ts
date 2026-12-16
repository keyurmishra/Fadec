/*
  Quizzes in the teaching studio: building them, publishing them, and reading
  and marking the attempts students hand in.

  - A quiz is DRAFT until published; then its window decides SCHEDULED, OPEN or
    CLOSED, and a manual close wins over the window, as with assignments.
  - Questions change only while the quiz is a draft. Once students can see it
    the question set is fixed, and unpublishing is refused once anyone has
    started, so a draft can never hide work already done against it.
  - Objective questions are scored on submit from the attempt's own snapshot.
    Short answers wait for a teacher; until every one is marked the attempt is
    TO_MARK and the student is not shown a score.

  Ownership is the course's instructor, checked in the query that reads the
  row, so another teacher's quiz or attempt answers 404.
*/
import type {
  QuizAttemptMarkingStatus,
  QuizKeyChangeDTO,
  QuizNumericKeyDTO,
  QuizOptionDTO,
  QuizOverrideDTO,
  QuizPlacementDTO,
  QuizQuestionAuthoringDTO,
  QuizQuestionInput,
  QuizQuestionType,
  QuizReleasePolicy,
  QuizStatisticsDTO,
  QuizStatusView,
  QuizValidationDTO,
  StudentQuizAnswerValue,
  TeacherQuizAnswerDTO,
  TeacherQuizAttemptDetailDTO,
  TeacherQuizAttemptSummaryDTO,
  TeacherQuizDetailDTO,
  TeacherQuizSummaryDTO,
} from '../contracts/quizzes'
import { QUIZ_STATISTICS_MINIMUM } from '../contracts/quizzes'
import { execute, newId, nowIso, query, queryOne, type Db } from './sql'

export const QUESTION_TYPES: QuizQuestionType[] = ['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE', 'SHORT_ANSWER', 'NUMERICAL']
export const RELEASE_POLICIES: QuizReleasePolicy[] = ['IMMEDIATE', 'AFTER_CLOSE', 'MANUAL']

/** Bounds on a numerical key, so a typo cannot store something absurd. */
export const NUMERIC_LIMIT = 1_000_000

/** The two fixed options every true/false question has. */
export const TRUE_FALSE_OPTIONS: QuizOptionDTO[] = [
  { id: 'true', text: 'True' },
  { id: 'false', text: 'False' },
]

export const MAX_SHORT_ANSWER_LENGTH = 5000

/* --------------------------------- rows ---------------------------------- */

export type QuizRow = {
  id: string
  course_id: string
  course_title: string
  title: string
  instructions: string
  opens_at: string
  closes_at: string
  duration_minutes: number
  attempts_allowed: number
  pass_percent: number
  release_policy: QuizReleasePolicy
  shuffle_questions: number
  status: string
  published_at: string | null
  released_at: string | null
  subject_id: string | null
  subject_name: string | null
  lecture_id: string | null
  lecture_title: string | null
  created_at: string
  updated_at: string
  question_count: number
  max_score: number
}

type TeacherQuizRow = QuizRow & {
  enrolled_count: number
  attempt_count: number
  student_count: number
  to_mark_count: number
  average_percent: number | null
}

type QuestionRow = {
  id: string
  quiz_id: string
  position: number
  type: QuizQuestionType
  prompt: string
  points: number
  options_json: string
  correct_json: string
  model_answer: string
  numeric_value: number | null
  numeric_tolerance: number | null
  unit: string | null
}

export type AttemptRow = {
  id: string
  quiz_id: string
  student_id: string
  student_name: string
  attempt_number: number
  status: 'IN_PROGRESS' | 'SUBMITTED'
  started_at: string
  expires_at: string
  submitted_at: string | null
  auto_submitted: number
  snapshot_json: string
  score: number | null
  max_score: number
  needs_marking: number
  result_notified_at: string | null
  regraded_at: string | null
}

export type AnswerRow = {
  attempt_id: string
  question_id: string
  value_json: string
  awarded_points: number | null
  is_correct: number | null
  comment: string
  override_reason: string | null
}

/** Shared by the studio and the portal: question totals come from the live question rows. */
export const QUIZ_TOTALS = `
  (SELECT COUNT(*) FROM quiz_questions q WHERE q.quiz_id = z.id) AS question_count,
  (SELECT COALESCE(SUM(q.points), 0) FROM quiz_questions q WHERE q.quiz_id = z.id) AS max_score,
  (SELECT sj.name FROM subjects sj WHERE sj.id = z.subject_id) AS subject_name,
  (SELECT lec.title FROM lessons lec WHERE lec.id = z.lecture_id) AS lecture_title`

/**
 * SQL for "this quiz's results may be shown", for a quiz aliased z. The one
 * parameter is the current time as an ISO string. isReleased() is the same
 * rule in code: keep the two in step.
 */
export const releasedSql = (nowParam: string) =>
  `(z.release_policy = 'IMMEDIATE'
    OR (z.release_policy = 'AFTER_CLOSE' AND (z.status = 'CLOSED' OR z.closes_at <= ${nowParam}))
    OR (z.release_policy = 'MANUAL' AND z.released_at IS NOT NULL))`

const SELECT_QUIZ = `
  SELECT z.*, c.title AS course_title, ${QUIZ_TOTALS},
         (SELECT COUNT(*) FROM course_enrolments e WHERE e.course_id = c.id AND e.status = 'ACTIVE') AS enrolled_count,
         (SELECT COUNT(*) FROM quiz_attempts t WHERE t.quiz_id = z.id AND t.status = 'SUBMITTED') AS attempt_count,
         (SELECT COUNT(DISTINCT t.student_id) FROM quiz_attempts t WHERE t.quiz_id = z.id AND t.status = 'SUBMITTED') AS student_count,
         (SELECT COUNT(*) FROM quiz_attempts t WHERE t.quiz_id = z.id AND t.status = 'SUBMITTED' AND t.needs_marking > 0) AS to_mark_count,
         (SELECT AVG(t.score * 100.0 / t.max_score) FROM quiz_attempts t
            WHERE t.quiz_id = z.id AND t.status = 'SUBMITTED' AND t.needs_marking = 0 AND t.max_score > 0) AS average_percent
  FROM quizzes z
  JOIN courses c ON c.id = z.course_id`

/* -------------------------------- helpers -------------------------------- */

/** Whether the quiz's release rule lets a student see a fully-marked result. Mirrors releasedSql(). */
export function isReleased(row: Pick<QuizRow, 'release_policy' | 'released_at' | 'published_at' | 'status' | 'opens_at' | 'closes_at'>, now = Date.now()): boolean {
  if (row.release_policy === 'MANUAL') return !!row.released_at
  if (row.release_policy === 'AFTER_CLOSE') return quizStatus(row, now) === 'CLOSED'
  return true
}

export const placementOf = (row: Pick<QuizRow, 'subject_id' | 'subject_name' | 'lecture_id' | 'lecture_title'>): QuizPlacementDTO => ({
  subjectId: row.subject_id,
  subjectName: row.subject_name,
  lectureId: row.lecture_id,
  lectureTitle: row.lecture_title,
})

export function quizStatus(row: Pick<QuizRow, 'published_at' | 'status' | 'opens_at' | 'closes_at'>, now = Date.now()): QuizStatusView {
  if (!row.published_at) return 'DRAFT'
  if (row.status === 'CLOSED') return 'CLOSED'
  if (Date.parse(row.opens_at) > now) return 'SCHEDULED'
  if (Date.parse(row.closes_at) <= now) return 'CLOSED'
  return 'OPEN'
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

export function questionDto(row: QuestionRow): QuizQuestionAuthoringDTO {
  return {
    id: row.id,
    position: row.position,
    type: row.type,
    prompt: row.prompt,
    points: row.points,
    options: parseJson<QuizOptionDTO[]>(row.options_json, []),
    correctOptionIds: parseJson<string[]>(row.correct_json, []),
    modelAnswer: row.model_answer,
    numeric: numericOf(row),
  }
}

export function numericOf(row: { type: QuizQuestionType; numeric_value: number | null; numeric_tolerance: number | null; unit: string | null }): QuizNumericKeyDTO | null {
  if (row.type !== 'NUMERICAL' || row.numeric_value === null) return null
  return { value: row.numeric_value, tolerance: row.numeric_tolerance ?? 0, unit: row.unit ?? '' }
}

export async function questionsFor(db: Db, quizId: string): Promise<QuizQuestionAuthoringDTO[]> {
  const rows = await query<QuestionRow>(db, `SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY position, id`, quizId)
  return rows.map(questionDto)
}

export const snapshotOf = (attempt: Pick<AttemptRow, 'snapshot_json'>) => parseJson<QuizQuestionAuthoringDTO[]>(attempt.snapshot_json, [])

export const answerValue = (row: Pick<AnswerRow, 'value_json'>) => parseJson<StudentQuizAnswerValue | null>(row.value_json, null)

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id))

/**
 * Score one answer against the frozen question. Choice questions are all or
 * nothing: a multiple-choice answer earns its points only when the selection is
 * exactly the key. A written short answer returns null, which means "a teacher
 * has to decide"; a blank one is simply wrong and needs nobody.
 */
export function autoScore(question: QuizQuestionAuthoringDTO, value: StudentQuizAnswerValue | null): { points: number; correct: boolean } | null {
  if (question.type === 'SHORT_ANSWER') {
    const text = value && 'text' in value ? value.text.trim() : ''
    return text ? null : { points: 0, correct: false }
  }
  if (question.type === 'NUMERICAL') {
    const given = value && 'number' in value && Number.isFinite(value.number) ? value.number : null
    const key = question.numeric
    // A tiny allowance absorbs floating-point noise, so 0.1 + 0.2 still matches 0.3 at tolerance 0.
    const correct = given !== null && !!key && Math.abs(given - key.value) <= key.tolerance + 1e-9 * Math.max(1, Math.abs(key.value))
    return { points: correct ? question.points : 0, correct }
  }
  const chosen = value && 'optionIds' in value ? value.optionIds : []
  const correct = chosen.length > 0 && sameSet(chosen, question.correctOptionIds)
  return { points: correct ? question.points : 0, correct }
}

/** Points and outstanding marking for an attempt, from its snapshot and answer rows. */
export function tally(questions: QuizQuestionAuthoringDTO[], answers: AnswerRow[]): { score: number; needsMarking: number } {
  let score = 0
  let needsMarking = 0
  for (const question of questions) {
    const answer = answers.find((a) => a.question_id === question.id)
    if (answer && answer.awarded_points !== null) {
      score += answer.awarded_points
      continue
    }
    const auto = autoScore(question, answer ? answerValue(answer) : null)
    if (auto) score += auto.points
    else needsMarking += 1
  }
  return { score, needsMarking }
}

export const answersFor = (db: Db, attemptId: string) => query<AnswerRow>(db, `SELECT * FROM quiz_answers WHERE attempt_id = ?1`, attemptId)

/**
 * Close an attempt: score every objective answer onto its row, record the
 * total, and leave short answers unmarked. `auto` marks an attempt the server
 * closed at its deadline. The status guard in the UPDATE makes a double submit
 * (two tabs, or a sweep racing the student's own submit) a no-op.
 */
export async function finaliseAttempt(db: Db, attempt: AttemptRow, auto: boolean, now = Date.now()): Promise<void> {
  const questions = snapshotOf(attempt)
  const answers = await answersFor(db, attempt.id)
  const at = new Date(now).toISOString()
  const submittedAt = auto ? attempt.expires_at : at

  const changed = await execute(
    db,
    `UPDATE quiz_attempts SET status = 'SUBMITTED', submitted_at = ?1, auto_submitted = ?2, updated_at = ?3 WHERE id = ?4 AND status = 'IN_PROGRESS'`,
    submittedAt,
    auto ? 1 : 0,
    at,
    attempt.id,
  )
  if (!changed) return

  const writes = questions.flatMap((question) => {
    const answer = answers.find((a) => a.question_id === question.id)
    const result = autoScore(question, answer ? answerValue(answer) : null)
    if (!result) return []
    if (answer) {
      return [
        db
          .prepare(`UPDATE quiz_answers SET awarded_points = ?1, is_correct = ?2 WHERE attempt_id = ?3 AND question_id = ?4`)
          .bind(result.points, result.correct ? 1 : 0, attempt.id, question.id),
      ]
    }
    return [
      db
        .prepare(`INSERT INTO quiz_answers (attempt_id, question_id, value_json, awarded_points, is_correct, comment, saved_at) VALUES (?1, ?2, 'null', ?3, ?4, '', ?5)`)
        .bind(attempt.id, question.id, result.points, result.correct ? 1 : 0, at),
    ]
  })
  if (writes.length) await db.batch(writes)

  const { score, needsMarking } = tally(questions, await answersFor(db, attempt.id))
  await execute(db, `UPDATE quiz_attempts SET score = ?1, needs_marking = ?2 WHERE id = ?3`, score, needsMarking, attempt.id)
}

/**
 * Hand in every open attempt whose deadline has passed. There is no scheduler,
 * so this runs lazily before any read that would show the attempt; the result
 * is the same as if a timer had fired at expires_at.
 */
export async function sweepExpired(db: Db, scope: { quizId?: string; studentId?: string }, now = Date.now()): Promise<void> {
  const at = new Date(now).toISOString()
  const filters = [`status = 'IN_PROGRESS'`, `expires_at <= ?1`]
  const params: unknown[] = [at]
  if (scope.quizId) {
    params.push(scope.quizId)
    filters.push(`quiz_id = ?${params.length}`)
  }
  if (scope.studentId) {
    params.push(scope.studentId)
    filters.push(`student_id = ?${params.length}`)
  }
  const expired = await query<AttemptRow>(db, `SELECT * FROM quiz_attempts WHERE ${filters.join(' AND ')}`, ...params)
  for (const attempt of expired) await finaliseAttempt(db, attempt, true, now)
}

/* ------------------------------- validation ------------------------------ */

export function publishValidation(row: Pick<QuizRow, 'title' | 'opens_at' | 'closes_at' | 'duration_minutes' | 'attempts_allowed' | 'pass_percent'>, questions: QuizQuestionAuthoringDTO[]): QuizValidationDTO {
  const title = row.title.trim().length >= 2
  const window = Date.parse(row.closes_at) > Date.parse(row.opens_at)
  const closesLater = Date.parse(row.closes_at) > Date.now()
  const hasQuestions = questions.length > 0
  const keyed = questions.every((q) => q.type === 'SHORT_ANSWER' || (q.type === 'NUMERICAL' ? !!q.numeric : q.correctOptionIds.length > 0))
  const rules =
    Number.isInteger(row.duration_minutes) &&
    row.duration_minutes >= 1 &&
    row.duration_minutes <= 600 &&
    Number.isInteger(row.attempts_allowed) &&
    row.attempts_allowed >= 1 &&
    row.attempts_allowed <= 10 &&
    Number.isInteger(row.pass_percent) &&
    row.pass_percent >= 0 &&
    row.pass_percent <= 100

  const requirements: QuizValidationDTO['requirements'] = [
    { key: 'title', label: 'Quiz title', satisfied: title, detail: title ? undefined : 'Give the quiz a title.' },
    { key: 'window', label: 'Closes after it opens', satisfied: window, detail: window ? undefined : 'Move the closing time later than the opening time.' },
    { key: 'future', label: 'Closing time still ahead', satisfied: closesLater, detail: closesLater ? undefined : 'A quiz that has already closed cannot be taken. Move the closing time.' },
    { key: 'questions', label: 'At least one question', satisfied: hasQuestions, detail: hasQuestions ? undefined : 'Add a question below.' },
    { key: 'key', label: 'Every choice and numerical question has an answer key', satisfied: keyed, detail: keyed ? undefined : 'Mark the correct option on each choice question, and the value on each numerical one.' },
    { key: 'rules', label: 'Duration, attempts and pass mark set', satisfied: rules, detail: rules ? undefined : 'Duration 1–600 minutes, 1–10 attempts, pass mark 0–100%.' },
  ]
  return { canPublish: requirements.every((r) => r.satisfied), requirements }
}

/**
 * Check a question payload and turn it into stored columns. Option ids are
 * generated here, never taken from the client, and true/false always gets the
 * same two fixed options.
 */
export type NormalisedQuestion = { type: QuizQuestionType; prompt: string; points: number; options: QuizOptionDTO[]; correct: string[]; modelAnswer: string; numeric: QuizNumericKeyDTO | null }

/** A finite number within ±NUMERIC_LIMIT, from a JSON number or a numeric string. */
export function numberFrom(value: unknown): number | null {
  if (typeof value === 'string' && value.trim() === '') return null
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN
  return Number.isFinite(n) && Math.abs(n) <= NUMERIC_LIMIT ? n : null
}

/** Check a numerical key: the value, a tolerance of zero or more, and an optional short unit. */
export function numericKeyFrom(body: { numericValue?: unknown; tolerance?: unknown; unit?: unknown }): { ok: true; value: QuizNumericKeyDTO } | { ok: false; field: string; error: string } {
  const value = numberFrom(body.numericValue)
  if (value === null) return { ok: false, field: 'numericValue', error: 'Enter the correct value as a number.' }
  const tolerance = body.tolerance === undefined || body.tolerance === null || body.tolerance === '' ? 0 : numberFrom(body.tolerance)
  if (tolerance === null || tolerance < 0) return { ok: false, field: 'tolerance', error: 'Enter the tolerance as zero or a positive number.' }
  const unit = typeof body.unit === 'string' ? body.unit.trim() : ''
  if (unit.length > 20) return { ok: false, field: 'unit', error: 'Keep the unit under 20 characters.' }
  return { ok: true, value: { value, tolerance, unit } }
}

export function normaliseQuestion(input: unknown): { ok: true; value: NormalisedQuestion } | { ok: false; field: string; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, field: 'form', error: 'Send the question as an object.' }
  const body = input as Partial<Record<keyof QuizQuestionInput, unknown>>

  const type = QUESTION_TYPES.find((t) => t === body.type)
  if (!type) return { ok: false, field: 'type', error: 'Choose a question type.' }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (prompt.length < 3 || prompt.length > 2000) return { ok: false, field: 'prompt', error: 'Write a question of 3–2,000 characters.' }

  const points = Number(body.points)
  if (!Number.isInteger(points) || points < 1 || points > 100) return { ok: false, field: 'points', error: 'Give the question 1–100 points.' }

  const modelAnswer = typeof body.modelAnswer === 'string' ? body.modelAnswer.trim() : ''
  if (modelAnswer.length > 2000) return { ok: false, field: 'modelAnswer', error: 'Keep the marking guide under 2,000 characters.' }

  const indexes = Array.isArray(body.correctIndexes) ? body.correctIndexes.map(Number) : []

  if (type === 'SHORT_ANSWER') return { ok: true, value: { type, prompt, points, options: [], correct: [], modelAnswer, numeric: null } }

  if (type === 'NUMERICAL') {
    const key = numericKeyFrom(body)
    if (!key.ok) return key
    return { ok: true, value: { type, prompt, points, options: [], correct: [], modelAnswer: '', numeric: key.value } }
  }

  if (type === 'TRUE_FALSE') {
    const index = indexes[0]
    if (indexes.length !== 1 || (index !== 0 && index !== 1)) return { ok: false, field: 'correct', error: 'Choose whether the statement is true or false.' }
    return { ok: true, value: { type, prompt, points, options: TRUE_FALSE_OPTIONS, correct: [TRUE_FALSE_OPTIONS[index].id], modelAnswer: '', numeric: null } }
  }

  const raw = Array.isArray(body.options) ? body.options : []
  const texts = raw.map((o) => (o && typeof o === 'object' && typeof (o as { text?: unknown }).text === 'string' ? (o as { text: string }).text.trim() : ''))
  if (texts.length < 2 || texts.length > 8) return { ok: false, field: 'options', error: 'Give between 2 and 8 options.' }
  if (texts.some((t) => !t || t.length > 500)) return { ok: false, field: 'options', error: 'Every option needs text, under 500 characters.' }
  if (new Set(texts.map((t) => t.toLowerCase())).size !== texts.length) return { ok: false, field: 'options', error: 'Two options have the same text.' }

  const unique = [...new Set(indexes)]
  if (unique.some((i) => !Number.isInteger(i) || i < 0 || i >= texts.length)) return { ok: false, field: 'correct', error: 'Mark a correct option from the list.' }
  if (type === 'SINGLE_CHOICE' && unique.length !== 1) return { ok: false, field: 'correct', error: 'Mark exactly one correct option.' }
  if (type === 'MULTIPLE_CHOICE' && unique.length < 1) return { ok: false, field: 'correct', error: 'Mark at least one correct option.' }

  const options = texts.map((text) => ({ id: newId('opt'), text }))
  return { ok: true, value: { type, prompt, points, options, correct: unique.sort((a, b) => a - b).map((i) => options[i].id), modelAnswer: '', numeric: null } }
}

/* -------------------------------- reading -------------------------------- */

function summary(row: TeacherQuizRow): TeacherQuizSummaryDTO {
  return {
    ...placementOf(row),
    id: row.id,
    courseId: row.course_id,
    courseTitle: row.course_title,
    title: row.title,
    status: quizStatus(row),
    opensAt: row.opens_at,
    closesAt: row.closes_at,
    durationMinutes: row.duration_minutes,
    attemptsAllowed: row.attempts_allowed,
    passPercent: row.pass_percent,
    releasePolicy: row.release_policy,
    questionCount: row.question_count,
    maxScore: row.max_score,
    attemptCount: row.attempt_count,
    studentCount: row.student_count,
    enrolledCount: row.enrolled_count,
    toMarkCount: row.to_mark_count,
    averagePercent: row.average_percent === null ? null : Math.round(row.average_percent),
    releasedAt: row.release_policy === 'MANUAL' ? row.released_at : null,
    updatedAt: row.updated_at,
  }
}

const markingStatus = (row: AttemptRow): QuizAttemptMarkingStatus => (row.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : row.needs_marking > 0 ? 'TO_MARK' : 'MARKED')

function attemptSummary(row: AttemptRow, passPercent: number): TeacherQuizAttemptSummaryDTO {
  const status = markingStatus(row)
  const percent = row.score !== null && row.max_score > 0 ? (row.score / row.max_score) * 100 : null
  return {
    id: row.id,
    quizId: row.quiz_id,
    studentId: row.student_id,
    studentName: row.student_name,
    attemptNumber: row.attempt_number,
    status,
    startedAt: row.started_at,
    submittedAt: row.submitted_at,
    autoSubmitted: !!row.auto_submitted,
    score: row.score,
    maxScore: row.max_score,
    passed: status === 'MARKED' && percent !== null ? percent >= passPercent : null,
    regradedAt: row.regraded_at,
  }
}

export async function quizzesForTeacher(db: Db, teacherId: string): Promise<TeacherQuizSummaryDTO[]> {
  const rows = await query<TeacherQuizRow>(db, `${SELECT_QUIZ} WHERE c.instructor_id = ?1 ORDER BY z.closes_at, z.id`, teacherId)
  return rows.map(summary)
}

async function quizRow(db: Db, teacherId: string, quizId: string): Promise<TeacherQuizRow | null> {
  return queryOne<TeacherQuizRow>(db, `${SELECT_QUIZ} WHERE z.id = ?1 AND c.instructor_id = ?2`, quizId, teacherId)
}

export async function quizDetail(db: Db, teacherId: string, quizId: string): Promise<TeacherQuizDetailDTO | null> {
  if (!(await quizRow(db, teacherId, quizId))) return null
  await sweepExpired(db, { quizId })
  const row = await quizRow(db, teacherId, quizId)
  if (!row) return null

  const [questions, attempts, keyChanges] = await Promise.all([
    questionsFor(db, quizId),
    query<AttemptRow>(
      db,
      `SELECT * FROM quiz_attempts WHERE quiz_id = ?1
       ORDER BY CASE WHEN status = 'SUBMITTED' AND needs_marking > 0 THEN 0 WHEN status = 'IN_PROGRESS' THEN 1 ELSE 2 END,
                COALESCE(submitted_at, started_at) DESC`,
      quizId,
    ),
    query<{ id: string; question_id: string; prompt: string | null; reason: string; changed_attempts: number; teacher_name: string | null; created_at: string }>(
      db,
      `SELECT k.id, k.question_id, q.prompt, k.reason, k.changed_attempts, t.name AS teacher_name, k.created_at
         FROM quiz_key_changes k LEFT JOIN quiz_questions q ON q.id = k.question_id LEFT JOIN teachers t ON t.id = k.teacher_id
        WHERE k.quiz_id = ?1 ORDER BY k.created_at DESC, k.id DESC`,
      quizId,
    ),
  ])
  const answers = await answersForQuiz(db, quizId)
  return {
    ...summary(row),
    instructions: row.instructions,
    shuffleQuestions: !!row.shuffle_questions,
    createdAt: row.created_at,
    publishedAt: row.published_at,
    editable: !row.published_at,
    questions,
    publish: publishValidation(row, questions),
    attempts: attempts.map((a) => attemptSummary(a, row.pass_percent)),
    statistics: quizStatistics(questions, attempts, answers),
    keyChanges: keyChanges.map(
      (k): QuizKeyChangeDTO => ({
        id: k.id,
        questionId: k.question_id,
        questionPrompt: k.prompt ?? 'A question since removed',
        reason: k.reason,
        changedAttempts: k.changed_attempts,
        teacherName: k.teacher_name ?? 'A teacher',
        at: k.created_at,
      }),
    ),
  }
}

const answersForQuiz = (db: Db, quizId: string) =>
  query<AnswerRow>(db, `SELECT a.* FROM quiz_answers a JOIN quiz_attempts t ON t.id = a.attempt_id WHERE t.quiz_id = ?1 AND t.status = 'SUBMITTED'`, quizId)

/**
 * Per-question and score-band figures over handed-in attempts with every
 * answer marked. Questions are matched by id across attempts, so a shuffled
 * order does not matter. Below QUIZ_STATISTICS_MINIMUM nothing is filled in.
 */
export function quizStatistics(questions: QuizQuestionAuthoringDTO[], attempts: AttemptRow[], answers: AnswerRow[]): QuizStatisticsDTO {
  const marked = attempts.filter((a) => a.status === 'SUBMITTED' && a.needs_marking === 0 && a.score !== null)
  const bands = Array.from({ length: 10 }, () => 0)
  const tooFew = marked.length < QUIZ_STATISTICS_MINIMUM
  if (tooFew) return { markedAttempts: marked.length, tooFew, questions: [], bands }

  for (const a of marked) {
    const percent = a.max_score > 0 ? ((a.score ?? 0) / a.max_score) * 100 : 0
    bands[Math.min(9, Math.floor(percent / 10))] += 1
  }
  const byQuestion = new Map<string, { n: number; full: number; points: number }>()
  for (const attempt of marked) {
    for (const question of snapshotOf(attempt)) {
      const answer = answers.find((x) => x.attempt_id === attempt.id && x.question_id === question.id)
      const points = answer?.awarded_points ?? 0
      const entry = byQuestion.get(question.id) ?? { n: 0, full: 0, points: 0 }
      entry.n += 1
      entry.points += points
      if (points >= question.points) entry.full += 1
      byQuestion.set(question.id, entry)
    }
  }
  return {
    markedAttempts: marked.length,
    tooFew,
    bands,
    questions: questions.map((q) => {
      const entry = byQuestion.get(q.id) ?? { n: 0, full: 0, points: 0 }
      return {
        questionId: q.id,
        position: q.position,
        type: q.type,
        prompt: q.prompt,
        points: q.points,
        answered: entry.n,
        correctPercent: entry.n ? Math.round((entry.full / entry.n) * 100) : 0,
        averagePoints: entry.n ? Math.round((entry.points / entry.n) * 10) / 10 : 0,
      }
    }),
  }
}

/* --------------------------------- quizzes ------------------------------- */

export type QuizFields = {
  title: string
  instructions: string
  opensAt: string
  closesAt: string
  durationMinutes: number
  attemptsAllowed: number
  passPercent: number
  releasePolicy: QuizReleasePolicy
  shuffleQuestions: boolean
  subjectId: string | null
  lectureId: string | null
}

export type QuizInput = QuizFields & { courseId: string }

export type Placement = { subjectId: string | null; lectureId: string | null }

/** What the quiz form offers: subjects on each of this teacher's courses, and their lectures. */
export async function placementOptions(db: Db, teacherId: string) {
  const [subjects, lectures] = await Promise.all([
    query<{ id: string; name: string; course_id: string }>(
      db,
      `SELECT s.id, s.name, sc.course_id FROM subjects s JOIN subject_courses sc ON sc.subject_id = s.id JOIN courses c ON c.id = sc.course_id
        WHERE c.instructor_id = ?1 ORDER BY s.name, sc.course_id`,
      teacherId,
    ),
    query<{ id: string; title: string; course_id: string; status: string }>(
      db,
      `SELECT l.id, l.title, l.course_id, l.status FROM lessons l JOIN courses c ON c.id = l.course_id
        LEFT JOIN curriculum_sections sec ON sec.id = l.section_id LEFT JOIN curriculum_chapters ch ON ch.id = l.chapter_id
        WHERE c.instructor_id = ?1 ORDER BY l.course_id, sec.position, ch.position, l.position, l.id`,
      teacherId,
    ),
  ])
  const bySubject = new Map<string, { id: string; name: string; courseIds: string[] }>()
  for (const row of subjects) {
    const entry = bySubject.get(row.id) ?? { id: row.id, name: row.name, courseIds: [] }
    entry.courseIds.push(row.course_id)
    bySubject.set(row.id, entry)
  }
  return {
    subjects: [...bySubject.values()],
    lectures: lectures.map((l) => ({ id: l.id, title: l.title, courseId: l.course_id, published: l.status === 'PUBLISHED' })),
  }
}

/**
 * Check where a quiz is placed. The subject must be linked to the quiz's
 * course and the lecture must be one of its lectures. A lecture filed under a
 * subject's syllabus fills in that subject when none was chosen.
 */
export async function resolvePlacement(db: Db, courseId: string, wanted: Placement): Promise<{ ok: true; value: Placement } | { ok: false; field: 'subjectId' | 'lectureId'; error: string }> {
  let subjectId = wanted.subjectId
  if (wanted.lectureId) {
    const lecture = await queryOne<{ id: string }>(db, `SELECT id FROM lessons WHERE id = ?1 AND course_id = ?2`, wanted.lectureId, courseId)
    if (!lecture) return { ok: false, field: 'lectureId', error: 'Choose a lecture from this quiz’s course.' }
    if (!subjectId) {
      const filed = await queryOne<{ subject_id: string }>(
        db,
        `SELECT tp.subject_id FROM subject_lesson_lectures k
           JOIN subject_lessons sl ON sl.id = k.subject_lesson_id
           JOIN subject_topics tp ON tp.id = sl.topic_id
           JOIN subject_courses sc ON sc.subject_id = tp.subject_id AND sc.course_id = ?2
          WHERE k.lecture_id = ?1`,
        wanted.lectureId,
        courseId,
      )
      subjectId = filed?.subject_id ?? null
    }
  }
  if (subjectId) {
    const linked = await queryOne<{ subject_id: string }>(db, `SELECT subject_id FROM subject_courses WHERE subject_id = ?1 AND course_id = ?2`, subjectId, courseId)
    if (!linked) return { ok: false, field: 'subjectId', error: 'Choose a subject taught on this quiz’s course.' }
  }
  return { ok: true, value: { subjectId, lectureId: wanted.lectureId } }
}
export type QuizPatch = Partial<QuizFields>

export async function createQuiz(db: Db, teacherId: string, input: QuizInput): Promise<TeacherQuizDetailDTO | null> {
  const course = await queryOne<{ id: string }>(db, `SELECT id FROM courses WHERE id = ?1 AND instructor_id = ?2`, input.courseId, teacherId)
  if (!course) return null

  const id = newId('quiz')
  const now = nowIso()
  await execute(
    db,
    `INSERT INTO quizzes (id, course_id, title, instructions, opens_at, closes_at, duration_minutes, attempts_allowed, pass_percent, release_policy, shuffle_questions, subject_id, lecture_id, status, published_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', NULL, ?, ?)`,
    id,
    input.courseId,
    input.title,
    input.instructions,
    input.opensAt,
    input.closesAt,
    input.durationMinutes,
    input.attemptsAllowed,
    input.passPercent,
    input.releasePolicy,
    input.shuffleQuestions ? 1 : 0,
    input.subjectId,
    input.lectureId,
    now,
    now,
  )
  return quizDetail(db, teacherId, id)
}

export async function updateQuiz(db: Db, teacherId: string, quizId: string, patch: QuizPatch): Promise<TeacherQuizDetailDTO | null> {
  if (!(await quizRow(db, teacherId, quizId))) return null

  const sets: string[] = []
  const params: unknown[] = []
  const push = (column: string, value: unknown) => {
    params.push(value)
    sets.push(`${column} = ?${params.length}`)
  }
  if (patch.title !== undefined) push('title', patch.title)
  if (patch.instructions !== undefined) push('instructions', patch.instructions)
  if (patch.opensAt !== undefined) push('opens_at', patch.opensAt)
  if (patch.closesAt !== undefined) push('closes_at', patch.closesAt)
  if (patch.durationMinutes !== undefined) push('duration_minutes', patch.durationMinutes)
  if (patch.attemptsAllowed !== undefined) push('attempts_allowed', patch.attemptsAllowed)
  if (patch.passPercent !== undefined) push('pass_percent', patch.passPercent)
  if (patch.releasePolicy !== undefined) push('release_policy', patch.releasePolicy)
  if (patch.shuffleQuestions !== undefined) push('shuffle_questions', patch.shuffleQuestions ? 1 : 0)
  if (patch.subjectId !== undefined) push('subject_id', patch.subjectId)
  if (patch.lectureId !== undefined) push('lecture_id', patch.lectureId)
  if (!sets.length) return quizDetail(db, teacherId, quizId)

  push('updated_at', nowIso())
  params.push(quizId)
  await execute(db, `UPDATE quizzes SET ${sets.join(', ')} WHERE id = ?${params.length}`, ...params)
  return quizDetail(db, teacherId, quizId)
}

export type PublishResult = { status: 'OK'; quiz: TeacherQuizDetailDTO } | { status: 'NOT_FOUND' } | { status: 'INVALID'; quiz: TeacherQuizDetailDTO } | { status: 'HAS_ATTEMPTS' }

export async function setQuizPublished(db: Db, teacherId: string, quizId: string, published: boolean): Promise<PublishResult> {
  const quiz = await quizDetail(db, teacherId, quizId)
  if (!quiz) return { status: 'NOT_FOUND' }
  if (published && !quiz.publish.canPublish) return { status: 'INVALID', quiz }
  if (!published) {
    const started = await queryOne<{ n: number }>(db, `SELECT COUNT(*) AS n FROM quiz_attempts WHERE quiz_id = ?1`, quizId)
    if ((started?.n ?? 0) > 0) return { status: 'HAS_ATTEMPTS' }
  }
  const now = nowIso()
  await execute(db, `UPDATE quizzes SET published_at = ?1, status = 'OPEN', updated_at = ?2 WHERE id = ?3`, published ? now : null, now, quizId)
  const updated = await quizDetail(db, teacherId, quizId)
  return updated ? { status: 'OK', quiz: updated } : { status: 'NOT_FOUND' }
}

/** Close early or re-open. Closing stops new attempts; open ones still run to their deadline. */
export async function setQuizClosed(db: Db, teacherId: string, quizId: string, closed: boolean): Promise<TeacherQuizDetailDTO | null> {
  if (!(await quizRow(db, teacherId, quizId))) return null
  await execute(db, `UPDATE quizzes SET status = ?1, updated_at = ?2 WHERE id = ?3`, closed ? 'CLOSED' : 'OPEN', nowIso(), quizId)
  return quizDetail(db, teacherId, quizId)
}

/* -------------------------------- questions ------------------------------ */

export type QuestionResult = { status: 'OK'; quiz: TeacherQuizDetailDTO } | { status: 'NOT_FOUND' } | { status: 'LOCKED' } | { status: 'NO_MOVE' }


async function draftQuiz(db: Db, teacherId: string, quizId: string): Promise<'OK' | 'NOT_FOUND' | 'LOCKED'> {
  const row = await quizRow(db, teacherId, quizId)
  if (!row) return 'NOT_FOUND'
  return row.published_at ? 'LOCKED' : 'OK'
}

/** The quiz a question belongs to, if that quiz is this teacher's. */
async function quizForQuestion(db: Db, teacherId: string, questionId: string): Promise<string | null> {
  const row = await queryOne<{ quiz_id: string }>(
    db,
    `SELECT q.quiz_id FROM quiz_questions q JOIN quizzes z ON z.id = q.quiz_id JOIN courses c ON c.id = z.course_id
     WHERE q.id = ?1 AND c.instructor_id = ?2`,
    questionId,
    teacherId,
  )
  return row?.quiz_id ?? null
}

async function touch(db: Db, quizId: string) {
  await execute(db, `UPDATE quizzes SET updated_at = ?1 WHERE id = ?2`, nowIso(), quizId)
}

async function withQuiz(db: Db, teacherId: string, quizId: string): Promise<QuestionResult> {
  const quiz = await quizDetail(db, teacherId, quizId)
  return quiz ? { status: 'OK', quiz } : { status: 'NOT_FOUND' }
}

export async function addQuestion(db: Db, teacherId: string, quizId: string, question: NormalisedQuestion): Promise<QuestionResult> {
  const state = await draftQuiz(db, teacherId, quizId)
  if (state !== 'OK') return { status: state }
  const last = await queryOne<{ p: number | null }>(db, `SELECT MAX(position) AS p FROM quiz_questions WHERE quiz_id = ?1`, quizId)
  const now = nowIso()
  await execute(
    db,
    `INSERT INTO quiz_questions (id, quiz_id, position, type, prompt, points, options_json, correct_json, model_answer, numeric_value, numeric_tolerance, unit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId('qq'),
    quizId,
    (last?.p ?? 0) + 1,
    question.type,
    question.prompt,
    question.points,
    JSON.stringify(question.options),
    JSON.stringify(question.correct),
    question.modelAnswer,
    question.numeric?.value ?? null,
    question.numeric?.tolerance ?? null,
    question.numeric?.unit ?? null,
    now,
    now,
  )
  await touch(db, quizId)
  return withQuiz(db, teacherId, quizId)
}

export async function replaceQuestion(db: Db, teacherId: string, questionId: string, question: NormalisedQuestion): Promise<QuestionResult> {
  const quizId = await quizForQuestion(db, teacherId, questionId)
  if (!quizId) return { status: 'NOT_FOUND' }
  const state = await draftQuiz(db, teacherId, quizId)
  if (state !== 'OK') return { status: state }
  await execute(
    db,
    `UPDATE quiz_questions SET type = ?1, prompt = ?2, points = ?3, options_json = ?4, correct_json = ?5, model_answer = ?6, updated_at = ?7,
            numeric_value = ?9, numeric_tolerance = ?10, unit = ?11 WHERE id = ?8`,
    question.type,
    question.prompt,
    question.points,
    JSON.stringify(question.options),
    JSON.stringify(question.correct),
    question.modelAnswer,
    nowIso(),
    questionId,
    question.numeric?.value ?? null,
    question.numeric?.tolerance ?? null,
    question.numeric?.unit ?? null,
  )
  await touch(db, quizId)
  return withQuiz(db, teacherId, quizId)
}

export async function deleteQuestion(db: Db, teacherId: string, questionId: string): Promise<QuestionResult> {
  const quizId = await quizForQuestion(db, teacherId, questionId)
  if (!quizId) return { status: 'NOT_FOUND' }
  const state = await draftQuiz(db, teacherId, quizId)
  if (state !== 'OK') return { status: state }
  await execute(db, `DELETE FROM quiz_questions WHERE id = ?1`, questionId)
  await touch(db, quizId)
  return withQuiz(db, teacherId, quizId)
}

export async function moveQuestion(db: Db, teacherId: string, questionId: string, direction: 'UP' | 'DOWN'): Promise<QuestionResult> {
  const quizId = await quizForQuestion(db, teacherId, questionId)
  if (!quizId) return { status: 'NOT_FOUND' }
  const state = await draftQuiz(db, teacherId, quizId)
  if (state !== 'OK') return { status: state }

  const rows = await query<{ id: string; position: number }>(db, `SELECT id, position FROM quiz_questions WHERE quiz_id = ?1 ORDER BY position, id`, quizId)
  const index = rows.findIndex((r) => r.id === questionId)
  const other = rows[direction === 'UP' ? index - 1 : index + 1]
  if (index < 0 || !other) return { status: 'NO_MOVE' }

  /* Renumber the whole list so a gap or a duplicate position from an older delete cannot stall a move. */
  const order = rows.map((r) => r.id)
  // Both indexes are fixed before the swap. Looking the second one up inside the
  // destructuring assignment found the slot just overwritten, so a move down
  // wrote the question back where it was and nothing moved.
  const otherIndex = direction === 'UP' ? index - 1 : index + 1
  ;[order[index], order[otherIndex]] = [order[otherIndex], order[index]]
  await db.batch(order.map((id, i) => db.prepare(`UPDATE quiz_questions SET position = ?1 WHERE id = ?2`).bind(i + 1, id)))
  await touch(db, quizId)
  return withQuiz(db, teacherId, quizId)
}

/* --------------------------------- marking ------------------------------- */

async function ownedAttempt(db: Db, teacherId: string, attemptId: string) {
  return queryOne<AttemptRow & { quiz_title: string; course_title: string; pass_percent: number }>(
    db,
    `SELECT t.*, z.title AS quiz_title, c.title AS course_title, z.pass_percent
     FROM quiz_attempts t JOIN quizzes z ON z.id = t.quiz_id JOIN courses c ON c.id = z.course_id
     WHERE t.id = ?1 AND c.instructor_id = ?2`,
    attemptId,
    teacherId,
  )
}

export async function attemptDetail(db: Db, teacherId: string, attemptId: string): Promise<TeacherQuizAttemptDetailDTO | null> {
  const first = await ownedAttempt(db, teacherId, attemptId)
  if (!first) return null
  if (first.status === 'IN_PROGRESS') await sweepExpired(db, { quizId: first.quiz_id })
  const row = (await ownedAttempt(db, teacherId, attemptId)) ?? first

  const [answers, overrides] = await Promise.all([
    answersFor(db, attemptId),
    query<{ question_id: string; previous_points: number | null; new_points: number; reason: string; teacher_name: string | null; created_at: string }>(
      db,
      `SELECT o.question_id, o.previous_points, o.new_points, o.reason, t.name AS teacher_name, o.created_at
         FROM quiz_answer_overrides o LEFT JOIN teachers t ON t.id = o.teacher_id
        WHERE o.attempt_id = ?1 ORDER BY o.created_at DESC, o.id DESC`,
      attemptId,
    ),
  ])
  const submitted = row.status === 'SUBMITTED'
  return {
    ...attemptSummary(row, row.pass_percent),
    quizTitle: row.quiz_title,
    courseTitle: row.course_title,
    passPercent: row.pass_percent,
    answers: snapshotOf(row).map((question): TeacherQuizAnswerDTO => {
      const answer = answers.find((a) => a.question_id === question.id)
      const value = answer ? answerValue(answer) : null
      return {
        question,
        selectedOptionIds: value && 'optionIds' in value ? value.optionIds : null,
        text: value && 'text' in value ? value.text : null,
        number: value && 'number' in value ? value.number : null,
        awardedPoints: submitted ? (answer?.awarded_points ?? null) : null,
        isCorrect: submitted && answer?.is_correct !== null && answer?.is_correct !== undefined ? !!answer.is_correct : null,
        comment: answer?.comment ?? '',
        overrideReason: answer?.override_reason ?? null,
      }
    }),
    overrides: overrides.map(
      (o): QuizOverrideDTO => ({
        questionId: o.question_id,
        previousPoints: o.previous_points,
        newPoints: o.new_points,
        reason: o.reason,
        teacherName: o.teacher_name ?? 'A teacher',
        at: o.created_at,
      }),
    ),
  }
}

export type MarkResult =
  | { status: 'OK'; attempt: TeacherQuizAttemptDetailDTO; scoreChanged: boolean }
  | { status: 'NOT_FOUND' }
  | { status: 'NOT_SUBMITTED' }
  | { status: 'NEEDS_REASON' }
  | { status: 'OUT_OF_RANGE'; max: number }

/**
 * Mark one short answer, or change a mark already given. A score the key gave
 * (choice and numerical questions) can be overridden too, but only with a
 * reason: the override is kept in quiz_answer_overrides, flagged on the answer
 * so a later key correction leaves it alone, and the attempt is marked as
 * regraded so the student sees that their mark changed.
 */
export async function markAnswer(db: Db, teacherId: string, attemptId: string, questionId: string, points: number, comment: string, reason = ''): Promise<MarkResult> {
  const row = await ownedAttempt(db, teacherId, attemptId)
  if (!row) return { status: 'NOT_FOUND' }
  if (row.status !== 'SUBMITTED') return { status: 'NOT_SUBMITTED' }
  const question = snapshotOf(row).find((q) => q.id === questionId)
  if (!question) return { status: 'NOT_FOUND' }
  if (!Number.isInteger(points) || points < 0 || points > question.points) return { status: 'OUT_OF_RANGE', max: question.points }
  const objective = question.type !== 'SHORT_ANSWER'
  if (objective && !reason) return { status: 'NEEDS_REASON' }

  const before = (await answersFor(db, attemptId)).find((a) => a.question_id === questionId)
  const previous = before?.awarded_points ?? null
  const now = nowIso()
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO quiz_answers (attempt_id, question_id, value_json, awarded_points, is_correct, comment, saved_at, marked_by, marked_at, override_reason)
         VALUES (?1, ?2, 'null', ?3, ?4, ?5, ?6, ?7, ?6, ?8)
         ON CONFLICT(attempt_id, question_id) DO UPDATE SET awarded_points = ?3, is_correct = ?4, comment = ?5, marked_by = ?7, marked_at = ?6,
           override_reason = COALESCE(?8, override_reason)`,
      )
      .bind(attemptId, questionId, points, points === question.points ? 1 : 0, comment, now, teacherId, objective ? reason : null),
  ]
  // An objective override, or a change to a short-answer mark already given, is a regrade.
  const regrade = objective ? previous !== points : previous !== null && previous !== points
  if (objective) {
    statements.push(
      db
        .prepare(`INSERT INTO quiz_answer_overrides (id, attempt_id, question_id, previous_points, new_points, reason, teacher_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(newId('qov'), attemptId, questionId, previous, points, reason, teacherId, now),
    )
  }
  await db.batch(statements)
  const { score, needsMarking } = tally(snapshotOf(row), await answersFor(db, attemptId))
  await execute(
    db,
    `UPDATE quiz_attempts SET score = ?1, needs_marking = ?2, updated_at = ?3, regraded_at = CASE WHEN ?5 THEN ?3 ELSE regraded_at END WHERE id = ?4`,
    score,
    needsMarking,
    now,
    attemptId,
    regrade ? 1 : 0,
  )

  const attempt = await attemptDetail(db, teacherId, attemptId)
  return attempt ? { status: 'OK', attempt, scoreChanged: row.score !== score } : { status: 'NOT_FOUND' }
}

/* ------------------------- delete, duplicate, release ------------------------- */

export type DeleteQuizResult = 'OK' | 'NOT_FOUND' | 'PUBLISHED' | 'HAS_ATTEMPTS'

/** Only a draft nobody has attempted can be deleted. Anything students have seen stays on record. */
export async function deleteQuiz(db: Db, teacherId: string, quizId: string): Promise<DeleteQuizResult> {
  const row = await quizRow(db, teacherId, quizId)
  if (!row) return 'NOT_FOUND'
  if (row.published_at) return 'PUBLISHED'
  const started = await queryOne<{ n: number }>(db, `SELECT COUNT(*) AS n FROM quiz_attempts WHERE quiz_id = ?1`, quizId)
  if ((started?.n ?? 0) > 0) return 'HAS_ATTEMPTS'
  await db.batch([
    db.prepare(`DELETE FROM quiz_questions WHERE quiz_id = ?1`).bind(quizId),
    db.prepare(`DELETE FROM quiz_key_changes WHERE quiz_id = ?1`).bind(quizId),
    db.prepare(`DELETE FROM quizzes WHERE id = ?1 AND published_at IS NULL`).bind(quizId),
  ])
  return 'OK'
}

/**
 * Copy a quiz into a new draft: settings, placement and questions, with new
 * ids and none of the attempts. The window keeps its length unless new dates
 * are given, and starts now.
 */
export async function duplicateQuiz(db: Db, teacherId: string, quizId: string, dates: { opensAt?: string; closesAt?: string }, now = Date.now()): Promise<TeacherQuizDetailDTO | null> {
  const row = await quizRow(db, teacherId, quizId)
  if (!row) return null
  const length = Math.max(60_000, Date.parse(row.closes_at) - Date.parse(row.opens_at))
  const opensAt = dates.opensAt ?? new Date(now).toISOString()
  const closesAt = dates.closesAt ?? new Date(Date.parse(opensAt) + length).toISOString()
  const id = newId('quiz')
  const at = new Date(now).toISOString()
  const title = `${row.title} (copy)`.slice(0, 120)
  const questions = await query<QuestionRow & { created_at: string }>(db, `SELECT * FROM quiz_questions WHERE quiz_id = ?1 ORDER BY position, id`, quizId)
  await db.batch([
    db
      .prepare(
        `INSERT INTO quizzes (id, course_id, title, instructions, opens_at, closes_at, duration_minutes, attempts_allowed, pass_percent, release_policy, shuffle_questions, subject_id, lecture_id, status, published_at, released_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', NULL, NULL, ?, ?)`,
      )
      .bind(id, row.course_id, title, row.instructions, opensAt, closesAt, row.duration_minutes, row.attempts_allowed, row.pass_percent, row.release_policy, row.shuffle_questions, row.subject_id, row.lecture_id, at, at),
    ...questions.map((q, index) =>
      db
        .prepare(
          `INSERT INTO quiz_questions (id, quiz_id, position, type, prompt, points, options_json, correct_json, model_answer, numeric_value, numeric_tolerance, unit, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(newId('qq'), id, index + 1, q.type, q.prompt, q.points, q.options_json, q.correct_json, q.model_answer, q.numeric_value, q.numeric_tolerance, q.unit, at, at),
    ),
  ])
  return quizDetail(db, teacherId, id)
}

export type ReleaseResult = { status: 'OK'; quiz: TeacherQuizDetailDTO } | { status: 'NOT_FOUND' } | { status: 'NOT_MANUAL' } | { status: 'DRAFT' } | { status: 'ALREADY' }

/** MANUAL quizzes only: show every fully-marked result. Later results show as soon as they are marked. */
export async function releaseResults(db: Db, teacherId: string, quizId: string): Promise<ReleaseResult> {
  const row = await quizRow(db, teacherId, quizId)
  if (!row) return { status: 'NOT_FOUND' }
  if (!row.published_at) return { status: 'DRAFT' }
  if (row.release_policy !== 'MANUAL') return { status: 'NOT_MANUAL' }
  if (row.released_at) return { status: 'ALREADY' }
  const at = nowIso()
  await execute(db, `UPDATE quizzes SET released_at = ?1, updated_at = ?1 WHERE id = ?2`, at, quizId)
  const quiz = await quizDetail(db, teacherId, quizId)
  return quiz ? { status: 'OK', quiz } : { status: 'NOT_FOUND' }
}

/* ------------------------------- key correction ------------------------------ */

export type KeyFixResult =
  | { status: 'OK'; quiz: TeacherQuizDetailDTO; changedAttempts: number }
  | { status: 'NOT_FOUND' }
  | { status: 'DRAFT' }
  | { status: 'NOT_KEYED' }
  | { status: 'INVALID'; field: string; error: string }
  | { status: 'UNCHANGED' }

/**
 * Correct the key of a question on a published quiz, then rescore every
 * attempt that delivered it. The prompt and options stay as they were: only
 * the key changes. Each attempt's snapshot gets the corrected key, so its
 * review shows the right answer, and answers a teacher overrode keep their
 * override. Attempts still in progress pick up the new key when handed in.
 */
export async function fixQuestionKey(db: Db, teacherId: string, questionId: string, input: { correctIndexes?: unknown; numericValue?: unknown; tolerance?: unknown }, reason: string): Promise<KeyFixResult> {
  const quizId = await quizForQuestion(db, teacherId, questionId)
  if (!quizId) return { status: 'NOT_FOUND' }
  const quiz = await quizRow(db, teacherId, quizId)
  if (!quiz) return { status: 'NOT_FOUND' }
  if (!quiz.published_at) return { status: 'DRAFT' }
  const live = (await questionsFor(db, quizId)).find((q) => q.id === questionId)
  if (!live) return { status: 'NOT_FOUND' }
  if (live.type === 'SHORT_ANSWER') return { status: 'NOT_KEYED' }

  let correct = live.correctOptionIds
  let numeric = live.numeric ?? null
  if (live.type === 'NUMERICAL') {
    const key = numericKeyFrom({ ...input, unit: live.numeric?.unit ?? '' })
    if (!key.ok) return { status: 'INVALID', field: key.field, error: key.error }
    numeric = key.value
    if (live.numeric && live.numeric.value === numeric.value && live.numeric.tolerance === numeric.tolerance) return { status: 'UNCHANGED' }
  } else {
    const indexes = Array.isArray(input.correctIndexes) ? [...new Set(input.correctIndexes.map(Number))] : []
    if (!indexes.length || indexes.some((i) => !Number.isInteger(i) || i < 0 || i >= live.options.length)) return { status: 'INVALID', field: 'correct', error: 'Mark a correct option from the list.' }
    if (live.type !== 'MULTIPLE_CHOICE' && indexes.length !== 1) return { status: 'INVALID', field: 'correct', error: 'Mark exactly one correct option.' }
    correct = indexes.sort((a, b) => a - b).map((i) => live.options[i].id)
    if (correct.length === live.correctOptionIds.length && correct.every((id) => live.correctOptionIds.includes(id))) return { status: 'UNCHANGED' }
  }
  const fixed: QuizQuestionAuthoringDTO = { ...live, correctOptionIds: correct, numeric }

  const now = nowIso()
  const attempts = await query<AttemptRow>(db, `SELECT * FROM quiz_attempts WHERE quiz_id = ?1`, quizId)
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`UPDATE quiz_questions SET correct_json = ?1, numeric_value = ?2, numeric_tolerance = ?3, updated_at = ?4 WHERE id = ?5`)
      .bind(JSON.stringify(correct), numeric?.value ?? null, numeric?.tolerance ?? null, now, questionId),
  ]
  let changedAttempts = 0
  for (const attempt of attempts) {
    const snapshot = snapshotOf(attempt)
    if (!snapshot.some((q) => q.id === questionId)) continue
    const nextSnapshot = snapshot.map((q) => (q.id === questionId ? { ...q, correctOptionIds: correct, numeric } : q))
    if (attempt.status !== 'SUBMITTED') {
      statements.push(db.prepare(`UPDATE quiz_attempts SET snapshot_json = ?1 WHERE id = ?2`).bind(JSON.stringify(nextSnapshot), attempt.id))
      continue
    }
    const answers = await answersFor(db, attempt.id)
    const answer = answers.find((a) => a.question_id === questionId)
    let nextAnswers = answers
    if (!answer?.override_reason) {
      const rescored = autoScore(fixed, answer ? answerValue(answer) : null) ?? { points: 0, correct: false }
      nextAnswers = answers.map((a) => (a.question_id === questionId ? { ...a, awarded_points: rescored.points, is_correct: rescored.correct ? 1 : 0 } : a))
      if (answer) {
        statements.push(
          db.prepare(`UPDATE quiz_answers SET awarded_points = ?1, is_correct = ?2 WHERE attempt_id = ?3 AND question_id = ?4`).bind(rescored.points, rescored.correct ? 1 : 0, attempt.id, questionId),
        )
      } else {
        statements.push(
          db
            .prepare(`INSERT INTO quiz_answers (attempt_id, question_id, value_json, awarded_points, is_correct, comment, saved_at) VALUES (?1, ?2, 'null', ?3, ?4, '', ?5)`)
            .bind(attempt.id, questionId, rescored.points, rescored.correct ? 1 : 0, now),
        )
      }
    }
    const { score, needsMarking } = tally(nextSnapshot, nextAnswers)
    const changed = score !== attempt.score
    if (changed) changedAttempts += 1
    statements.push(
      db
        .prepare(`UPDATE quiz_attempts SET snapshot_json = ?1, score = ?2, needs_marking = ?3, updated_at = ?4, regraded_at = CASE WHEN ?5 THEN ?4 ELSE regraded_at END WHERE id = ?6`)
        .bind(JSON.stringify(nextSnapshot), score, needsMarking, now, changed ? 1 : 0, attempt.id),
    )
  }
  statements.push(
    db
      .prepare(`INSERT INTO quiz_key_changes (id, quiz_id, question_id, previous_key_json, new_key_json, reason, changed_attempts, teacher_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(
        newId('qkc'),
        quizId,
        questionId,
        JSON.stringify({ correctOptionIds: live.correctOptionIds, numeric: live.numeric ?? null }),
        JSON.stringify({ correctOptionIds: correct, numeric }),
        reason,
        changedAttempts,
        teacherId,
        now,
      ),
    db.prepare(`UPDATE quizzes SET updated_at = ?1 WHERE id = ?2`).bind(now, quizId),
  )
  await db.batch(statements)
  const detail = await quizDetail(db, teacherId, quizId)
  return detail ? { status: 'OK', quiz: detail, changedAttempts } : { status: 'NOT_FOUND' }
}
