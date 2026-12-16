/*
  The question bank (M10): reusable questions kept under a subject.

  A teacher reaches a subject's bank when the subject is linked to one of
  their courses. Every such teacher can read the bank and copy from it; only
  the author changes or deletes a bank question. Anything outside that reach
  answers 404, like every other foreign resource.

  Moving a question either way is a copy. A quiz never points into the bank,
  so editing or deleting a bank question cannot change a quiz, an attempt or
  a mark.
*/
import type { BankQuestionDTO, BankSubjectDTO, QuestionBankDTO, QuizOptionDTO, QuizQuestionType, TeacherQuizDetailDTO } from '../contracts/quizzes'
import { execute, newId, nowIso, placeholders, query, queryOne, type Db } from './sql'
import { numericOf, quizDetail, type NormalisedQuestion } from './quizzes'

type BankRow = {
  id: string
  subject_id: string
  subject_name: string
  topic: string
  type: QuizQuestionType
  prompt: string
  points: number
  options_json: string
  correct_json: string
  numeric_value: number | null
  numeric_tolerance: number | null
  unit: string | null
  model_answer: string
  author_teacher_id: string
  author_name: string | null
  updated_at: string
}

const parse = <T>(value: string, fallback: T): T => {
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

/** Subjects linked to one of this teacher's courses: the banks they can reach. */
const REACHABLE = `SELECT DISTINCT sc.subject_id FROM subject_courses sc JOIN courses c ON c.id = sc.course_id WHERE c.instructor_id = ?1`

const SELECT_BANK = `
  SELECT b.*, s.name AS subject_name, t.name AS author_name
    FROM question_bank b
    JOIN subjects s ON s.id = b.subject_id
    LEFT JOIN teachers t ON t.id = b.author_teacher_id
   WHERE b.subject_id IN (${REACHABLE})`

function dto(row: BankRow, teacherId: string): BankQuestionDTO {
  return {
    id: row.id,
    subjectId: row.subject_id,
    subjectName: row.subject_name,
    topic: row.topic,
    type: row.type,
    prompt: row.prompt,
    points: row.points,
    options: parse<QuizOptionDTO[]>(row.options_json, []),
    correctOptionIds: parse<string[]>(row.correct_json, []),
    modelAnswer: row.model_answer,
    numeric: numericOf(row),
    authorName: row.author_name ?? 'A teacher',
    editable: row.author_teacher_id === teacherId,
    updatedAt: row.updated_at,
  }
}

export async function bankSubjects(db: Db, teacherId: string): Promise<BankSubjectDTO[]> {
  const rows = await query<{ id: string; name: string; n: number }>(
    db,
    `SELECT s.id, s.name, (SELECT COUNT(*) FROM question_bank b WHERE b.subject_id = s.id) AS n
       FROM subjects s WHERE s.id IN (${REACHABLE}) ORDER BY s.name`,
    teacherId,
  )
  return rows.map((r) => ({ id: r.id, name: r.name, questionCount: r.n }))
}

export async function canReachSubject(db: Db, teacherId: string, subjectId: string): Promise<boolean> {
  const row = await queryOne<{ subject_id: string }>(db, `${REACHABLE} AND sc.subject_id = ?2`, teacherId, subjectId)
  return !!row
}

export async function questionBank(db: Db, teacherId: string, subjectId: string | null): Promise<QuestionBankDTO> {
  const [subjects, rows] = await Promise.all([
    bankSubjects(db, teacherId),
    subjectId
      ? query<BankRow>(db, `${SELECT_BANK} AND b.subject_id = ?2 ORDER BY b.topic, b.updated_at DESC, b.id`, teacherId, subjectId)
      : query<BankRow>(db, `${SELECT_BANK} ORDER BY s.name, b.topic, b.updated_at DESC, b.id`, teacherId),
  ])
  return { subjects, items: rows.map((r) => dto(r, teacherId)) }
}

async function bankRow(db: Db, teacherId: string, id: string): Promise<BankRow | null> {
  return queryOne<BankRow>(db, `${SELECT_BANK} AND b.id = ?2`, teacherId, id)
}

export async function bankQuestion(db: Db, teacherId: string, id: string): Promise<BankQuestionDTO | null> {
  const row = await bankRow(db, teacherId, id)
  return row ? dto(row, teacherId) : null
}

export type BankWrite = { status: 'OK'; item: BankQuestionDTO } | { status: 'NOT_FOUND' } | { status: 'NOT_AUTHOR' }

export async function createBankQuestion(db: Db, teacherId: string, subjectId: string, topic: string, q: NormalisedQuestion): Promise<BankWrite> {
  if (!(await canReachSubject(db, teacherId, subjectId))) return { status: 'NOT_FOUND' }
  const id = newId('bq')
  const now = nowIso()
  await execute(
    db,
    `INSERT INTO question_bank (id, subject_id, topic, type, prompt, points, options_json, correct_json, numeric_value, numeric_tolerance, unit, model_answer, author_teacher_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    subjectId,
    topic,
    q.type,
    q.prompt,
    q.points,
    JSON.stringify(q.options),
    JSON.stringify(q.correct),
    q.numeric?.value ?? null,
    q.numeric?.tolerance ?? null,
    q.numeric?.unit ?? null,
    q.modelAnswer,
    teacherId,
    now,
    now,
  )
  const item = await bankQuestion(db, teacherId, id)
  return item ? { status: 'OK', item } : { status: 'NOT_FOUND' }
}

export async function updateBankQuestion(db: Db, teacherId: string, id: string, subjectId: string, topic: string, q: NormalisedQuestion): Promise<BankWrite> {
  const row = await bankRow(db, teacherId, id)
  if (!row) return { status: 'NOT_FOUND' }
  if (row.author_teacher_id !== teacherId) return { status: 'NOT_AUTHOR' }
  if (!(await canReachSubject(db, teacherId, subjectId))) return { status: 'NOT_FOUND' }
  await execute(
    db,
    `UPDATE question_bank SET subject_id = ?1, topic = ?2, type = ?3, prompt = ?4, points = ?5, options_json = ?6, correct_json = ?7,
            numeric_value = ?8, numeric_tolerance = ?9, unit = ?10, model_answer = ?11, updated_at = ?12 WHERE id = ?13`,
    subjectId,
    topic,
    q.type,
    q.prompt,
    q.points,
    JSON.stringify(q.options),
    JSON.stringify(q.correct),
    q.numeric?.value ?? null,
    q.numeric?.tolerance ?? null,
    q.numeric?.unit ?? null,
    q.modelAnswer,
    nowIso(),
    id,
  )
  const item = await bankQuestion(db, teacherId, id)
  return item ? { status: 'OK', item } : { status: 'NOT_FOUND' }
}

export async function deleteBankQuestion(db: Db, teacherId: string, id: string): Promise<'OK' | 'NOT_FOUND' | 'NOT_AUTHOR'> {
  const row = await bankRow(db, teacherId, id)
  if (!row) return 'NOT_FOUND'
  if (row.author_teacher_id !== teacherId) return 'NOT_AUTHOR'
  await execute(db, `DELETE FROM question_bank WHERE id = ?1`, id)
  return 'OK'
}

export type CopyToQuizResult = { status: 'OK'; quiz: TeacherQuizDetailDTO; added: number } | { status: 'NOT_FOUND' } | { status: 'LOCKED' } | { status: 'MISSING' }

/**
 * Copy bank questions onto the end of a draft quiz, in the order given. Every
 * id must be a bank question this teacher can reach, or nothing is copied.
 * Option ids are kept: they only need to be unique within their question.
 */
export async function copyBankToQuiz(db: Db, teacherId: string, quizId: string, bankIds: string[]): Promise<CopyToQuizResult> {
  const quiz = await queryOne<{ id: string; published_at: string | null }>(
    db,
    `SELECT z.id, z.published_at FROM quizzes z JOIN courses c ON c.id = z.course_id WHERE z.id = ?1 AND c.instructor_id = ?2`,
    quizId,
    teacherId,
  )
  if (!quiz) return { status: 'NOT_FOUND' }
  if (quiz.published_at) return { status: 'LOCKED' }

  const ids = [...new Set(bankIds)]
  if (!ids.length) return { status: 'MISSING' }
  const rows = await query<BankRow>(db, `${SELECT_BANK} AND b.id IN (${placeholders(ids.length)})`, teacherId, ...ids)
  if (rows.length !== ids.length) return { status: 'MISSING' }
  const byId = new Map(rows.map((r) => [r.id, r]))

  const last = await queryOne<{ p: number | null }>(db, `SELECT MAX(position) AS p FROM quiz_questions WHERE quiz_id = ?1`, quizId)
  const now = nowIso()
  await db.batch([
    ...ids.map((id, index) => {
      const r = byId.get(id)!
      return db
        .prepare(
          `INSERT INTO quiz_questions (id, quiz_id, position, type, prompt, points, options_json, correct_json, model_answer, numeric_value, numeric_tolerance, unit, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(newId('qq'), quizId, (last?.p ?? 0) + index + 1, r.type, r.prompt, r.points, r.options_json, r.correct_json, r.model_answer, r.numeric_value, r.numeric_tolerance, r.unit, now, now)
    }),
    db.prepare(`UPDATE quizzes SET updated_at = ?1 WHERE id = ?2`).bind(now, quizId),
  ])
  const detail = await quizDetail(db, teacherId, quizId)
  return detail ? { status: 'OK', quiz: detail, added: ids.length } : { status: 'NOT_FOUND' }
}

/** Copy one of this teacher's quiz questions into a subject's bank. */
export async function saveQuestionToBank(db: Db, teacherId: string, questionId: string, subjectId: string, topic: string): Promise<BankWrite> {
  const q = await queryOne<{
    type: QuizQuestionType
    prompt: string
    points: number
    options_json: string
    correct_json: string
    numeric_value: number | null
    numeric_tolerance: number | null
    unit: string | null
    model_answer: string
  }>(
    db,
    `SELECT q.* FROM quiz_questions q JOIN quizzes z ON z.id = q.quiz_id JOIN courses c ON c.id = z.course_id WHERE q.id = ?1 AND c.instructor_id = ?2`,
    questionId,
    teacherId,
  )
  if (!q) return { status: 'NOT_FOUND' }
  return createBankQuestion(db, teacherId, subjectId, topic, {
    type: q.type,
    prompt: q.prompt,
    points: q.points,
    options: parse<QuizOptionDTO[]>(q.options_json, []),
    correct: parse<string[]>(q.correct_json, []),
    modelAnswer: q.model_answer,
    numeric: numericOf(q),
  })
}
