/*
  Routes added by M10: quiz delete, duplicate, manual release, key correction,
  the question bank, results tables, and quiz result emails.

  The quiz authoring and attempt routes from before M10 stay in index.ts.
  Teacher routes take the teacher from the signed session and answer 404 for
  anything outside their courses. The student's results come from their own
  enrolments. The office reads any course's results behind the admin check.
*/
import { Hono } from 'hono'

import type { Caller } from './auth/identity'
import { studentFrom, teacherFrom } from './auth/identity'
import { deliverSoon, emailSettings } from './email'
import type { Env } from './env'
import { apiError, badJson, invalid } from './errors'
import { readBody } from './http'
import { quizResultEmails, type QuizResultScope } from './notifications'
import { courseResults, resultsCsv, studentResults } from './results'
import { courseForTeacher } from '../teacher/courses'
import { deleteQuiz, duplicateQuiz, fixQuestionKey, normaliseQuestion, releaseResults, type NormalisedQuestion } from '../teacher/quizzes'
import type { FieldErrors } from '../shared/validation'
import { canReachSubject, copyBankToQuiz, createBankQuestion, deleteBankQuestion, questionBank, saveQuestionToBank, updateBankQuestion } from '../teacher/question-bank'
import type { Db } from '../teacher/sql'

const noTeacher = () => apiError(401, 'Sign in to the teaching studio to continue.')
const noStudent = () => apiError(401, 'Sign in to the student portal to continue.')
const quizNotFound = () => apiError(404, 'That quiz is not in one of your courses.')
const questionNotFound = () => apiError(404, 'That question is not in one of your quizzes.')
const bankNotFound = () => apiError(404, 'That question is not in a bank you can use.')
const subjectNotFound = () => apiError(404, 'That subject is not linked to one of your courses.')
const courseNotFound = () => apiError(404, 'That course could not be found.')

type Ctx = { env: Env; executionCtx: { waitUntil(promise: Promise<unknown>): void }; req: { url: string } }

/**
 * Queue result emails for whatever in `scope` has just become visible, and
 * start sending. Never fails the request it rides on: the cron catches
 * anything missed here.
 */
export async function notifyQuizResults(c: Ctx, scope: QuizResultScope) {
  try {
    const db = c.env.DB
    const statements = await quizResultEmails(db, emailSettings(c.env).mode, new URL(c.req.url).origin, scope)
    if (!statements.length) return
    await db.batch(statements)
    deliverSoon(c)
  } catch (error) {
    console.error('Queuing quiz result emails failed:', error)
  }
}

/** The cron's pass: results that became visible without a request, such as a quiz reaching its closing time. */
export async function notifyQuizResultsScheduled(db: Db, env: Env) {
  const origin = env.APP_ORIGIN?.replace(/\/+$/, '')
  if (!origin) return 0
  const statements = await quizResultEmails(db, emailSettings(env).mode, origin, {})
  if (statements.length) await db.batch(statements)
  return statements.length
}

const reasonFrom = (value: unknown): { ok: true; value: string } | { ok: false; error: string } => {
  const reason = typeof value === 'string' ? value.trim() : ''
  if (reason.length < 5) return { ok: false, error: 'Give a short reason, at least 5 characters. Students do not see it.' }
  if (reason.length > 500) return { ok: false, error: 'Keep the reason under 500 characters.' }
  return { ok: true, value: reason }
}

const topicFrom = (value: unknown): { ok: true; value: string } | { ok: false } => {
  if (value === undefined || value === null) return { ok: true, value: '' }
  if (typeof value !== 'string' || value.trim().length > 80) return { ok: false }
  return { ok: true, value: value.trim() }
}

const csvResponse = (csv: string, name: string) =>
  new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name.replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'results'}-results.csv"`,
      'cache-control': 'no-store',
    },
  })

/* -------------------------------- teacher -------------------------------- */

export const teacherQuizRoutes = new Hono<{ Bindings: Env }>()

teacherQuizRoutes.delete('/quizzes/:quizId', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const result = await deleteQuiz(c.env.DB, teacher.teacherId, c.req.param('quizId'))
  if (result === 'NOT_FOUND') return quizNotFound()
  if (result === 'PUBLISHED') return apiError(409, 'Only a draft can be deleted. Unpublish it first, or close it to keep its results.')
  if (result === 'HAS_ATTEMPTS') return apiError(409, 'Students have attempted this quiz, so it is kept on record. Close it instead.')
  return c.body(null, 204)
})

teacherQuizRoutes.post('/quizzes/:quizId/duplicate', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const body = (await readBody(c.req.raw)) ?? {}
  const dates: { opensAt?: string; closesAt?: string } = {}
  for (const key of ['opensAt', 'closesAt'] as const) {
    const value = body[key]
    if (value === undefined || value === null || value === '') continue
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return invalid({ [key]: 'Enter a valid date and time.' })
    dates[key] = new Date(value).toISOString()
  }
  if (dates.opensAt && dates.closesAt && Date.parse(dates.closesAt) <= Date.parse(dates.opensAt)) return invalid({ closesAt: 'The quiz must close after it opens.' })
  const copy = await duplicateQuiz(c.env.DB, teacher.teacherId, c.req.param('quizId'), dates)
  if (!copy) return quizNotFound()
  return c.json(copy, 201)
})

teacherQuizRoutes.post('/quizzes/:quizId/release', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const quizId = c.req.param('quizId')
  const result = await releaseResults(c.env.DB, teacher.teacherId, quizId)
  if (result.status === 'NOT_FOUND') return quizNotFound()
  if (result.status === 'DRAFT') return apiError(409, 'Publish the quiz before releasing results.')
  if (result.status === 'NOT_MANUAL') return apiError(409, 'This quiz releases results by its own rule. Switch it to "Released by me" to release them by hand.')
  if (result.status === 'ALREADY') return apiError(409, 'Results for this quiz are already released.')
  await notifyQuizResults(c, { quizId })
  return c.json(result.quiz)
})

teacherQuizRoutes.post('/quizzes/:quizId/questions/from-bank', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const ids = Array.isArray(body.bankIds) ? body.bankIds.filter((id): id is string => typeof id === 'string') : []
  if (!ids.length || ids.length !== (body.bankIds as unknown[]).length) return invalid({ bankIds: 'Choose at least one question from the bank.' })
  if (ids.length > 50) return invalid({ bankIds: 'Add at most 50 questions at a time.' })
  const result = await copyBankToQuiz(c.env.DB, teacher.teacherId, c.req.param('quizId'), ids)
  if (result.status === 'NOT_FOUND') return quizNotFound()
  if (result.status === 'LOCKED') return apiError(409, 'Questions are fixed once a quiz is published. Unpublish it to edit them.')
  if (result.status === 'MISSING') return bankNotFound()
  return c.json({ quiz: result.quiz, added: result.added }, 201)
})

teacherQuizRoutes.post('/quiz-questions/:questionId/key', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const reason = reasonFrom(body.reason)
  if (!reason.ok) return invalid({ reason: reason.error })
  const result = await fixQuestionKey(c.env.DB, teacher.teacherId, c.req.param('questionId'), body, reason.value)
  if (result.status === 'NOT_FOUND') return questionNotFound()
  if (result.status === 'DRAFT') return apiError(409, 'This quiz is still a draft: edit the question instead.')
  if (result.status === 'NOT_KEYED') return apiError(409, 'Short answers have no key. Change the marks on each attempt instead.')
  if (result.status === 'INVALID') return invalid({ [result.field]: result.error })
  if (result.status === 'UNCHANGED') return invalid({ correct: 'That is the key already. Change it, or cancel.' })
  return c.json({ quiz: result.quiz, changedAttempts: result.changedAttempts })
})

teacherQuizRoutes.post('/quiz-questions/:questionId/save-to-bank', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const subjectId = typeof body.subjectId === 'string' ? body.subjectId : ''
  if (!subjectId) return invalid({ subjectId: 'Choose the subject whose bank this goes in.' })
  const topic = topicFrom(body.topic)
  if (!topic.ok) return invalid({ topic: 'Keep the topic under 80 characters.' })
  if (!(await canReachSubject(c.env.DB, teacher.teacherId, subjectId))) return subjectNotFound()
  const result = await saveQuestionToBank(c.env.DB, teacher.teacherId, c.req.param('questionId'), subjectId, topic.value)
  if (result.status !== 'OK') return questionNotFound()
  return c.json(result.item, 201)
})

teacherQuizRoutes.get('/question-bank', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const subjectId = c.req.query('subjectId') || null
  if (subjectId && !(await canReachSubject(c.env.DB, teacher.teacherId, subjectId))) return subjectNotFound()
  c.header('cache-control', 'no-store')
  return c.json(await questionBank(c.env.DB, teacher.teacherId, subjectId))
})

async function bankInput(body: Record<string, unknown>): Promise<{ ok: false; errors: FieldErrors } | { ok: true; subjectId: string; topic: string; question: NormalisedQuestion }> {
  const subjectId = typeof body.subjectId === 'string' ? body.subjectId : ''
  if (!subjectId) return { ok: false, errors: { subjectId: 'Choose the subject whose bank this goes in.' } }
  const topic = topicFrom(body.topic)
  if (!topic.ok) return { ok: false, errors: { topic: 'Keep the topic under 80 characters.' } }
  const question = normaliseQuestion(body)
  if (!question.ok) return { ok: false, errors: { [question.field]: question.error } }
  return { ok: true, subjectId, topic: topic.value, question: question.value }
}

teacherQuizRoutes.post('/question-bank', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const input = await bankInput(body)
  if (!input.ok) return invalid(input.errors)
  const result = await createBankQuestion(c.env.DB, teacher.teacherId, input.subjectId, input.topic, input.question)
  if (result.status !== 'OK') return subjectNotFound()
  return c.json(result.item, 201)
})

teacherQuizRoutes.put('/question-bank/:id', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const input = await bankInput(body)
  if (!input.ok) return invalid(input.errors)
  const result = await updateBankQuestion(c.env.DB, teacher.teacherId, c.req.param('id'), input.subjectId, input.topic, input.question)
  if (result.status === 'NOT_FOUND') return bankNotFound()
  if (result.status === 'NOT_AUTHOR') return apiError(409, 'Only the teacher who wrote this question can change it. Copy it into a quiz to adapt it.')
  return c.json(result.item)
})

teacherQuizRoutes.delete('/question-bank/:id', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const result = await deleteBankQuestion(c.env.DB, teacher.teacherId, c.req.param('id'))
  if (result === 'NOT_FOUND') return bankNotFound()
  if (result === 'NOT_AUTHOR') return apiError(409, 'Only the teacher who wrote this question can delete it.')
  return c.body(null, 204)
})

teacherQuizRoutes.get('/courses/:courseId/results', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const courseId = c.req.param('courseId')
  if (!(await courseForTeacher(c.env.DB, teacher.teacherId, courseId))) return courseNotFound()
  const results = await courseResults(c.env.DB, courseId)
  if (!results) return courseNotFound()
  c.header('cache-control', 'no-store')
  return c.json(results)
})

teacherQuizRoutes.get('/courses/:courseId/results.csv', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const courseId = c.req.param('courseId')
  if (!(await courseForTeacher(c.env.DB, teacher.teacherId, courseId))) return courseNotFound()
  const results = await courseResults(c.env.DB, courseId)
  if (!results) return courseNotFound()
  return csvResponse(resultsCsv(results), results.courseTitle)
})

/* -------------------------------- student -------------------------------- */

export const studentQuizRoutes = new Hono<{ Bindings: Env }>()

studentQuizRoutes.get('/results', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  const results = await studentResults(c.env.DB, student.id)
  await notifyQuizResults(c, { studentId: student.id })
  c.header('cache-control', 'no-store')
  return c.json(results)
})

/* --------------------------------- office -------------------------------- */

export const quizAdmin = new Hono<{ Bindings: Env; Variables: { admin: Caller } }>()

quizAdmin.get('/courses/:courseId/results', async (c) => {
  const results = await courseResults(c.env.DB, c.req.param('courseId'))
  if (!results) return courseNotFound()
  c.header('cache-control', 'no-store')
  return c.json(results)
})

quizAdmin.get('/courses/:courseId/results.csv', async (c) => {
  const results = await courseResults(c.env.DB, c.req.param('courseId'))
  if (!results) return courseNotFound()
  return csvResponse(resultsCsv(results), results.courseTitle)
})
