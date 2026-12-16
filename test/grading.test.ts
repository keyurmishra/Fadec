import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { adminCookie, call, OTHER_TEACHER, studentCookie, teacherCookie, testDb } from './harness'

/*
  M10: quizzes and grading, end to end through the Worker against D1.

  Numerical questions, a quiz's subject and lecture, delete and duplicate,
  results released by hand, overrides and key corrections, the question bank,
  results tables and their CSV, question statistics, and the one email per
  released result. Every test builds its own quizzes on the PPL course. "Now"
  is pinned so windows and deadlines are deterministic.
*/
const NOW = new Date('2026-11-25T12:00:00.000Z')

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterAll(() => vi.useRealTimers())

const PRIYA = { email: 'priya.nair@fadec.example' }
const THEO = { email: 'theo.bennett@fadec.example' }
const MAYA = { email: 'maya.okafor@fadec.example' }
const SOFIA = { email: 'sofia.rossi@fadec.example' } // CPL only

const BASE = { courseId: 'crs-ppl', title: 'Navigation check', opensAt: '2026-11-20T09:00:00.000Z', closesAt: '2026-12-10T17:00:00.000Z' }
const SINGLE = { type: 'SINGLE_CHOICE', prompt: 'Which airspace class is uncontrolled?', points: 2, options: [{ text: 'Class A' }, { text: 'Class G' }, { text: 'Class C' }], correctIndexes: [1] }
const NUMERIC = { type: 'NUMERICAL', prompt: 'Magnetic heading to steer, in degrees?', points: 3, numericValue: 245, tolerance: 2, unit: '°' }
const SHORT = { type: 'SHORT_ANSWER', prompt: 'Explain the semicircular rule.', points: 4, modelAnswer: 'Odd thousands eastbound.' }

type Question = { id: string; type: string; options: { id: string; text: string }[]; correctOptionIds: string[]; numeric?: { value: number; tolerance: number; unit: string } | null }

async function createQuiz(cookie: string, overrides: Record<string, unknown> = {}) {
  const res = await call('/api/teacher/quizzes', { cookie, body: { ...BASE, ...overrides } })
  expect(res.status, JSON.stringify(res.json)).toBe(201)
  return res.json as { id: string; subjectId: string | null; lectureId: string | null; questions: Question[] }
}

async function addQuestion(cookie: string, quizId: string, question: Record<string, unknown>) {
  const res = await call(`/api/teacher/quizzes/${quizId}/questions`, { cookie, body: question })
  expect(res.status, JSON.stringify(res.json)).toBe(201)
  return res.json as { questions: Question[] }
}

async function publishedQuiz(cookie: string, questions: Record<string, unknown>[], overrides: Record<string, unknown> = {}) {
  const quiz = await createQuiz(cookie, overrides)
  let latest: Question[] = []
  for (const q of questions) latest = (await addQuestion(cookie, quiz.id, q)).questions
  const published = await call(`/api/teacher/quizzes/${quiz.id}/publish`, { cookie, method: 'POST' })
  expect(published.status, JSON.stringify(published.json)).toBe(200)
  return { id: quiz.id, questions: latest }
}

const optionId = (q: Question, text: string) => q.options.find((o) => o.text === text)!.id

/** Start, answer and hand in one attempt. `answers` maps question id to the value saved. */
async function sit(cookie: string, quizId: string, answers: Record<string, unknown>) {
  const started = await call(`/api/student/quizzes/${quizId}/attempt`, { cookie, method: 'POST' })
  expect(started.status, JSON.stringify(started.json)).toBe(200)
  const attemptId = started.json.id as string
  for (const [questionId, value] of Object.entries(answers)) {
    const saved = await call(`/api/student/quiz-attempts/${attemptId}/answers/${questionId}`, { cookie, method: 'PUT', body: { value } })
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
  }
  const submitted = await call(`/api/student/quiz-attempts/${attemptId}/submit`, { cookie, method: 'POST' })
  expect(submitted.status, JSON.stringify(submitted.json)).toBe(200)
  return submitted.json as { id: string; result: { score: number; percent: number; questions: { questionId: string; awardedPoints: number; correctNumber: unknown }[] } | null; resultPending: string | null; regradedAt: string | null }
}

const quizEmails = async (attemptId?: string) =>
  (
    await testDb()
      .prepare(`SELECT * FROM email_outbox WHERE kind = 'QUIZ_RESULT' ${attemptId ? 'AND dedupe_key = ?1' : ''} ORDER BY created_at, id`)
      .bind(...(attemptId ? [`quiz-result:${attemptId}`] : []))
      .all<{ to_email: string; subject: string; body: string; dedupe_key: string }>()
  ).results

describe('numerical questions', () => {
  it('validates the key, scores within the tolerance and never sends the key early', async () => {
    const teacher = await teacherCookie()
    const quiz = await createQuiz(teacher)
    for (const [body, field] of [
      [{ ...NUMERIC, numericValue: undefined }, 'numericValue'],
      [{ ...NUMERIC, numericValue: 'two hundred' }, 'numericValue'],
      [{ ...NUMERIC, tolerance: -1 }, 'tolerance'],
      [{ ...NUMERIC, unit: 'x'.repeat(21) }, 'unit'],
      [{ ...NUMERIC, numericValue: 1e9 }, 'numericValue'],
    ] as const) {
      const res = await call(`/api/teacher/quizzes/${quiz.id}/questions`, { cookie: teacher, body })
      expect(res.status, field).toBe(422)
      expect(Object.keys(res.json.fieldErrors)).toEqual([field])
    }
    const added = await addQuestion(teacher, quiz.id, NUMERIC)
    expect(added.questions[0].numeric).toEqual({ value: 245, tolerance: 2, unit: '°' })
    expect((await call(`/api/teacher/quizzes/${quiz.id}/publish`, { cookie: teacher, method: 'POST' })).status).toBe(200)
    const q = added.questions[0]

    const priya = await studentCookie(PRIYA)
    const started = await call(`/api/student/quizzes/${quiz.id}/attempt`, { cookie: priya, method: 'POST' })
    expect(started.json.questions[0]).toEqual({ id: q.id, type: 'NUMERICAL', prompt: NUMERIC.prompt, points: 3, options: [], unit: '°' })
    expect(JSON.stringify(started.json)).not.toContain('245')

    const save = (value: unknown) => call(`/api/student/quiz-attempts/${started.json.id}/answers/${q.id}`, { cookie: priya, method: 'PUT', body: { value } })
    expect((await save({ number: 'abc' })).status).toBe(422)
    expect((await save({ optionIds: [] })).status).toBe(422)
    expect((await save({ text: '247' })).status).toBe(422)
    expect((await save({ number: 247 })).status).toBe(200)
    expect((await save({ number: null })).status).toBe(200)
    expect((await save({ number: '247' })).status).toBe(200)
    const done = await call(`/api/student/quiz-attempts/${started.json.id}/submit`, { cookie: priya, method: 'POST' })
    expect(done.json.result).toEqual(expect.objectContaining({ score: 3, maxScore: 3 }))
    expect(done.json.result.questions[0]).toEqual(expect.objectContaining({ awardedPoints: 3, isCorrect: true, correctNumber: { value: 245, tolerance: 2 } }))
    expect(done.json.answers[q.id]).toEqual({ number: 247 })

    // Just outside the tolerance is wrong; a blank is wrong without anyone marking it.
    const theo = await studentCookie(THEO)
    expect((await sit(theo, quiz.id, { [q.id]: { number: 247.5 } })).result!.score).toBe(0)
    const maya = await studentCookie(MAYA)
    const blank = await sit(maya, quiz.id, {})
    expect(blank.resultPending).toBeNull()
    expect(blank.result!.score).toBe(0)
  })
})

describe('where a quiz sits', () => {
  it('checks the subject and lecture against the course, and shows the quiz under its lecture', async () => {
    const teacher = await teacherCookie()
    const cplLecture = await testDb().prepare(`SELECT id FROM lessons WHERE course_id = 'crs-cpl' LIMIT 1`).first<{ id: string }>()
    expect((await call('/api/teacher/quizzes', { cookie: teacher, body: { ...BASE, lectureId: cplLecture!.id } })).json.fieldErrors).toHaveProperty('lectureId')
    expect((await call('/api/teacher/quizzes', { cookie: teacher, body: { ...BASE, subjectId: 'sub-inav' } })).json.fieldErrors).toHaveProperty('subjectId')
    expect((await call('/api/teacher/quizzes', { cookie: teacher, body: { ...BASE, subjectId: 42 } })).status).toBe(422)

    // A lecture filed under a subject's syllabus brings its subject with it.
    const quiz = await createQuiz(teacher, { lectureId: 'les-crs-ppl-1-2-1' })
    expect(quiz).toEqual(expect.objectContaining({ subjectId: 'sub-met', lectureId: 'les-crs-ppl-1-2-1' }))
    const list = await call('/api/teacher/quizzes', { cookie: teacher })
    expect(list.json.subjects.find((s: { id: string }) => s.id === 'sub-met').courseIds).toContain('crs-ppl')
    expect(list.json.lectures.some((l: { id: string }) => l.id === 'les-crs-ppl-1-2-1')).toBe(true)

    // Moving it off the lecture keeps the subject; a foreign subject is refused on edit too.
    const moved = await call(`/api/teacher/quizzes/${quiz.id}`, { cookie: teacher, method: 'PATCH', body: { lectureId: null } })
    expect(moved.json).toEqual(expect.objectContaining({ subjectId: 'sub-met', lectureId: null }))
    expect((await call(`/api/teacher/quizzes/${quiz.id}`, { cookie: teacher, method: 'PATCH', body: { subjectId: 'sub-inav' } })).status).toBe(422)
    await call(`/api/teacher/quizzes/${quiz.id}`, { cookie: teacher, method: 'PATCH', body: { lectureId: 'les-crs-ppl-1-2-1' } })
    await addQuestion(teacher, quiz.id, SINGLE)

    // A draft is not under the lecture; once published, it is.
    const priya = await studentCookie(PRIYA)
    const before = await call('/api/student/lectures/les-crs-ppl-1-2-1', { cookie: priya })
    expect(before.status, JSON.stringify(before.json)).toBe(200)
    expect(before.json.quizzes.some((z: { id: string }) => z.id === quiz.id)).toBe(false)
    await call(`/api/teacher/quizzes/${quiz.id}/publish`, { cookie: teacher, method: 'POST' })
    const after = await call('/api/student/lectures/les-crs-ppl-1-2-1', { cookie: priya })
    expect(after.json.quizzes.find((z: { id: string }) => z.id === quiz.id)).toEqual({ id: quiz.id, title: BASE.title, status: 'OPEN', attemptsUsed: 0, attemptsAllowed: 1, bestPercent: null })

    const summary = (await call('/api/student/quizzes', { cookie: priya })).json.items.find((z: { id: string }) => z.id === quiz.id)
    expect(summary).toEqual(expect.objectContaining({ subjectId: 'sub-met', subjectName: 'Meteorology', lectureId: 'les-crs-ppl-1-2-1' }))
  })
})

describe('delete and duplicate', () => {
  it('deletes only an unattempted draft and copies any quiz into a new draft', async () => {
    const teacher = await teacherCookie()
    const draft = await createQuiz(teacher)
    await addQuestion(teacher, draft.id, SINGLE)
    expect((await call(`/api/teacher/quizzes/${draft.id}`, { cookie: await teacherCookie(OTHER_TEACHER), method: 'DELETE' })).status).toBe(404)
    expect((await call(`/api/teacher/quizzes/${draft.id}`, { cookie: teacher, method: 'DELETE' })).status).toBe(204)
    expect((await call(`/api/teacher/quizzes/${draft.id}`, { cookie: teacher })).status).toBe(404)
    expect((await testDb().prepare(`SELECT COUNT(*) AS n FROM quiz_questions WHERE quiz_id = ?1`).bind(draft.id).first<{ n: number }>())!.n).toBe(0)

    const live = await publishedQuiz(teacher, [SINGLE, NUMERIC], { subjectId: 'sub-gnav', releasePolicy: 'MANUAL' })
    expect((await call(`/api/teacher/quizzes/${live.id}`, { cookie: teacher, method: 'DELETE' })).status).toBe(409)
    await sit(await studentCookie(PRIYA), live.id, {})

    expect((await call(`/api/teacher/quizzes/${live.id}/duplicate`, { cookie: teacher, body: { opensAt: 'soon' } })).status).toBe(422)
    const copy = await call(`/api/teacher/quizzes/${live.id}/duplicate`, { cookie: teacher, body: {} })
    expect(copy.status).toBe(201)
    expect(copy.json).toEqual(
      expect.objectContaining({ title: `${BASE.title} (copy)`, status: 'DRAFT', subjectId: 'sub-gnav', releasePolicy: 'MANUAL', releasedAt: null, attemptCount: 0, attempts: [], questionCount: 2 }),
    )
    expect(copy.json.opensAt).toBe(NOW.toISOString())
    expect(Date.parse(copy.json.closesAt) - Date.parse(copy.json.opensAt)).toBe(Date.parse(BASE.closesAt) - Date.parse(BASE.opensAt))
    expect(copy.json.questions.map((q: Question) => q.id)).not.toContain(live.questions[0].id)
    expect(copy.json.questions[1].numeric).toEqual(NUMERIC.numericValue && { value: 245, tolerance: 2, unit: '°' })
  })
})

describe('results released by hand', () => {
  it('holds results until the teacher releases them, then emails each student once', async () => {
    const teacher = await teacherCookie()
    const quiz = await publishedQuiz(teacher, [SINGLE], { releasePolicy: 'MANUAL' })
    const single = quiz.questions[0]
    const priya = await studentCookie(PRIYA)
    const handed = await sit(priya, quiz.id, { [single.id]: { optionIds: [optionId(single, 'Class G')] } })
    expect(handed.resultPending).toBe('MANUAL')
    expect(handed.result).toBeNull()
    expect(JSON.stringify(handed)).not.toContain('correctOptionIds')
    expect(await quizEmails(handed.id)).toHaveLength(0)

    // Not in the results table or the progress figures yet.
    const before = (await call('/api/student/results', { cookie: priya })).json.courses.find((c: { courseId: string }) => c.courseId === 'crs-ppl')
    expect(before.items.find((i: { id: string }) => i.id === quiz.id).cell).toEqual(expect.objectContaining({ state: 'NOT_RELEASED', percent: null }))

    expect((await call(`/api/teacher/quizzes/${quiz.id}/release`, { cookie: await teacherCookie(OTHER_TEACHER), method: 'POST' })).status).toBe(404)
    const released = await call(`/api/teacher/quizzes/${quiz.id}/release`, { cookie: teacher, method: 'POST' })
    expect(released.status).toBe(200)
    expect(released.json.releasedAt).toBe(NOW.toISOString())
    expect((await call(`/api/teacher/quizzes/${quiz.id}/release`, { cookie: teacher, method: 'POST' })).status).toBe(409)

    const after = await call(`/api/student/quiz-attempts/${handed.id}`, { cookie: priya })
    expect(after.json.resultPending).toBeNull()
    expect(after.json.result).toEqual(expect.objectContaining({ score: 2, percent: 100 }))
    const emails = await quizEmails(handed.id)
    expect(emails).toHaveLength(1)
    expect(emails[0]).toEqual(expect.objectContaining({ to_email: PRIYA.email, subject: `Your result for ${BASE.title} is ready` }))
    expect(emails[0].body).toContain(`/learn/quizzes/${quiz.id}`)
    expect(emails[0].body).not.toContain('Class G')

    // Reading it again queues nothing more.
    await call(`/api/student/quizzes/${quiz.id}`, { cookie: priya })
    expect(await quizEmails(handed.id)).toHaveLength(1)

    // Release is only for MANUAL quizzes.
    const immediate = await publishedQuiz(teacher, [SINGLE])
    expect((await call(`/api/teacher/quizzes/${immediate.id}/release`, { cookie: teacher, method: 'POST' })).status).toBe(409)
  })

  it('emails on submit, after marking, never twice, and not to students who opted out', async () => {
    const teacher = await teacherCookie()
    const quiz = await publishedQuiz(teacher, [SINGLE, SHORT], { attemptsAllowed: 2 })
    const [single, short] = quiz.questions
    const maya = await studentCookie(MAYA)
    const first = await sit(maya, quiz.id, { [single.id]: { optionIds: [optionId(single, 'Class A')] }, [short.id]: { text: 'Odd east.' } })
    expect(first.resultPending).toBe('MARKING')
    expect(await quizEmails(first.id)).toHaveLength(0)
    const mark = await call(`/api/teacher/quiz-attempts/${first.id}/answers/${short.id}`, { cookie: teacher, method: 'PUT', body: { points: 3 } })
    expect(mark.status).toBe(200)
    expect(await quizEmails(first.id)).toHaveLength(1)

    // A regrade after release does not email again.
    expect((await call(`/api/teacher/quiz-attempts/${first.id}/answers/${short.id}`, { cookie: teacher, method: 'PUT', body: { points: 4 } })).status).toBe(200)
    expect(await quizEmails(first.id)).toHaveLength(1)

    // Theo turned marks emails off: his result is stamped as handled, and no email is written.
    const theoUser = await testDb().prepare(`SELECT user_id FROM students WHERE email = ?1`).bind(THEO.email).first<{ user_id: string }>()
    await testDb().prepare(`INSERT INTO email_preferences (user_id, announcements, marks, updated_at) VALUES (?1, 1, 0, ?2) ON CONFLICT(user_id) DO UPDATE SET marks = 0`).bind(theoUser!.user_id, NOW.toISOString()).run()
    const quiz2 = await publishedQuiz(teacher, [SINGLE])
    const theoAttempt = await sit(await studentCookie(THEO), quiz2.id, {})
    expect(await quizEmails(theoAttempt.id)).toHaveLength(0)
    const stamped = await testDb().prepare(`SELECT result_notified_at FROM quiz_attempts WHERE id = ?1`).bind(theoAttempt.id).first<{ result_notified_at: string | null }>()
    expect(stamped!.result_notified_at).not.toBeNull()
  })
})

describe('regrading', () => {
  it('overrides a key score only with a reason, and keeps the history', async () => {
    const teacher = await teacherCookie()
    const quiz = await publishedQuiz(teacher, [SINGLE, NUMERIC])
    const [single, numeric] = quiz.questions
    const priya = await studentCookie(PRIYA)
    const attempt = await sit(priya, quiz.id, { [single.id]: { optionIds: [optionId(single, 'Class A')] }, [numeric.id]: { number: 250 } })
    expect(attempt.result!.score).toBe(0)
    expect(attempt.regradedAt).toBeNull()

    const put = (questionId: string, body: unknown) => call(`/api/teacher/quiz-attempts/${attempt.id}/answers/${questionId}`, { cookie: teacher, method: 'PUT', body })
    expect((await put(numeric.id, { points: 2 })).json.fieldErrors).toHaveProperty('reason')
    expect((await put(numeric.id, { points: 2, reason: 'ok' })).status).toBe(422)
    expect((await put(numeric.id, { points: 4, reason: 'Rounded the variation the other way.' })).status).toBe(422)
    const overridden = await put(numeric.id, { points: 2, reason: 'Rounded the variation the other way.' })
    expect(overridden.status).toBe(200)
    expect(overridden.json.score).toBe(2)
    expect(overridden.json.regradedAt).toBe(NOW.toISOString())
    expect(overridden.json.overrides).toEqual([
      expect.objectContaining({ questionId: numeric.id, previousPoints: 0, newPoints: 2, reason: 'Rounded the variation the other way.', teacherName: expect.any(String) }),
    ])
    expect(overridden.json.answers.find((a: { question: { id: string } }) => a.question.id === numeric.id)).toEqual(
      expect.objectContaining({ awardedPoints: 2, number: 250, overrideReason: 'Rounded the variation the other way.' }),
    )

    const seen = await call(`/api/student/quiz-attempts/${attempt.id}`, { cookie: priya })
    expect(seen.json.result.score).toBe(2)
    expect(seen.json.regradedAt).toBe(NOW.toISOString())
    expect(JSON.stringify(seen.json)).not.toContain('Rounded the variation')
  })

  it('corrects a published key, rescores handed-in attempts and leaves overrides alone', async () => {
    const teacher = await teacherCookie()
    // The key wrongly says Class A.
    const quiz = await publishedQuiz(teacher, [{ ...SINGLE, correctIndexes: [0] }, SHORT], { attemptsAllowed: 1 })
    const [single, short] = quiz.questions
    const classG = { optionIds: [optionId(single, 'Class G')] }
    const priya = await sit(await studentCookie(PRIYA), quiz.id, { [single.id]: classG })
    const theo = await sit(await studentCookie(THEO), quiz.id, { [single.id]: classG })
    const maya = await sit(await studentCookie(MAYA), quiz.id, { [single.id]: { optionIds: [optionId(single, 'Class A')] } })
    expect([priya, theo, maya].map((a) => a.result?.score ?? null)).toEqual([0, 0, 2])

    // Theo's mark was already overridden by hand: the correction leaves it.
    await call(`/api/teacher/quiz-attempts/${theo.id}/answers/${single.id}`, { cookie: teacher, method: 'PUT', body: { points: 1, reason: 'Half credit agreed in class.' } })

    const fix = (questionId: string, body: unknown) => call(`/api/teacher/quiz-questions/${questionId}/key`, { cookie: teacher, body })
    expect((await fix(single.id, { correctIndexes: [1] })).json.fieldErrors).toHaveProperty('reason')
    expect((await fix(single.id, { correctIndexes: [0], reason: 'No change at all.' })).status).toBe(422)
    expect((await fix(single.id, { correctIndexes: [0, 1], reason: 'Two answers is not allowed.' })).status).toBe(422)
    expect((await fix(short.id, { correctIndexes: [0], reason: 'Short answers have no key.' })).status).toBe(409)
    expect((await call(`/api/teacher/quiz-questions/${single.id}/key`, { cookie: await teacherCookie(OTHER_TEACHER), body: { correctIndexes: [1], reason: 'Not my quiz at all.' } })).status).toBe(404)

    const fixed = await fix(single.id, { correctIndexes: [1], reason: 'Class G is the uncontrolled class.' })
    expect(fixed.status, JSON.stringify(fixed.json)).toBe(200)
    expect(fixed.json.changedAttempts).toBe(2)
    expect(fixed.json.quiz.questions[0].correctOptionIds).toEqual([optionId(single, 'Class G')])
    expect(fixed.json.quiz.keyChanges[0]).toEqual(expect.objectContaining({ questionId: single.id, changedAttempts: 2, reason: 'Class G is the uncontrolled class.' }))

    const score = async (id: string) => (await testDb().prepare(`SELECT score, regraded_at FROM quiz_attempts WHERE id = ?1`).bind(id).first<{ score: number; regraded_at: string | null }>())!
    expect(await score(priya.id)).toEqual({ score: 2, regraded_at: NOW.toISOString() })
    expect((await score(theo.id)).score).toBe(1)
    expect(await score(maya.id)).toEqual({ score: 0, regraded_at: NOW.toISOString() })

    // The attempt's own review shows the corrected key.
    const review = await call(`/api/teacher/quiz-attempts/${priya.id}`, { cookie: teacher })
    expect(review.json.answers[0].question.correctOptionIds).toEqual([optionId(single, 'Class G')])

    // A draft's key is changed by editing the question instead.
    const draft = await createQuiz(teacher)
    const q = (await addQuestion(teacher, draft.id, SINGLE)).questions[0]
    expect((await fix(q.id, { correctIndexes: [0], reason: 'Draft questions are edited.' })).status).toBe(409)
  })
})

describe('question bank', () => {
  it('keeps questions per subject, copies them both ways and lets only the author edit', async () => {
    const teacher = await teacherCookie()
    const other = await teacherCookie(OTHER_TEACHER)
    expect((await call('/api/teacher/question-bank')).status).toBe(401)

    const bank = await call('/api/teacher/question-bank', { cookie: teacher })
    expect(bank.json.subjects.map((s: { id: string }) => s.id)).toEqual(expect.arrayContaining(['sub-met', 'sub-gnav', 'sub-airlaw']))
    // Tomas teaches no course with a subject: every bank is out of reach.
    expect((await call('/api/teacher/question-bank', { cookie: other })).json.subjects).toEqual([])
    expect((await call('/api/teacher/question-bank?subjectId=sub-met', { cookie: other })).status).toBe(404)

    expect((await call('/api/teacher/question-bank', { cookie: teacher, body: { ...NUMERIC } })).json.fieldErrors).toHaveProperty('subjectId')
    expect((await call('/api/teacher/question-bank', { cookie: teacher, body: { ...NUMERIC, subjectId: 'sub-gnav', topic: 'x'.repeat(81) } })).status).toBe(422)
    expect((await call('/api/teacher/question-bank', { cookie: other, body: { ...NUMERIC, subjectId: 'sub-gnav' } })).status).toBe(404)
    const created = await call('/api/teacher/question-bank', { cookie: teacher, body: { ...NUMERIC, subjectId: 'sub-gnav', topic: 'Wind triangle' } })
    expect(created.status).toBe(201)
    expect(created.json).toEqual(expect.objectContaining({ subjectId: 'sub-gnav', subjectName: 'General Navigation', topic: 'Wind triangle', type: 'NUMERICAL', numeric: { value: 245, tolerance: 2, unit: '°' }, editable: true }))
    const bankId = created.json.id

    // Copy into a draft; the copy is independent of the bank.
    const quiz = await createQuiz(teacher)
    expect((await call(`/api/teacher/quizzes/${quiz.id}/questions/from-bank`, { cookie: teacher, body: { bankIds: [] } })).status).toBe(422)
    expect((await call(`/api/teacher/quizzes/${quiz.id}/questions/from-bank`, { cookie: teacher, body: { bankIds: ['bq-nope'] } })).status).toBe(404)
    const copied = await call(`/api/teacher/quizzes/${quiz.id}/questions/from-bank`, { cookie: teacher, body: { bankIds: [bankId] } })
    expect(copied.status).toBe(201)
    expect(copied.json.added).toBe(1)
    expect(copied.json.quiz.questions[0]).toEqual(expect.objectContaining({ type: 'NUMERICAL', prompt: NUMERIC.prompt, numeric: { value: 245, tolerance: 2, unit: '°' } }))
    const edited = await call(`/api/teacher/question-bank/${bankId}`, { cookie: teacher, method: 'PUT', body: { ...NUMERIC, numericValue: 250, subjectId: 'sub-gnav', topic: 'Wind triangle' } })
    expect(edited.json.numeric.value).toBe(250)
    expect((await call(`/api/teacher/quizzes/${quiz.id}`, { cookie: teacher })).json.questions[0].numeric.value).toBe(245)

    // Save a quiz question into a bank, then a published quiz refuses bank copies.
    const single = (await addQuestion(teacher, quiz.id, SINGLE)).questions[1]
    expect((await call(`/api/teacher/quiz-questions/${single.id}/save-to-bank`, { cookie: teacher, body: { subjectId: 'sub-nope' } })).status).toBe(404)
    const saved = await call(`/api/teacher/quiz-questions/${single.id}/save-to-bank`, { cookie: teacher, body: { subjectId: 'sub-airlaw', topic: 'Airspace' } })
    expect(saved.status).toBe(201)
    expect(saved.json).toEqual(expect.objectContaining({ type: 'SINGLE_CHOICE', subjectId: 'sub-airlaw', topic: 'Airspace' }))
    expect(saved.json.correctOptionIds).toEqual([saved.json.options[1].id])
    await call(`/api/teacher/quizzes/${quiz.id}/publish`, { cookie: teacher, method: 'POST' })
    expect((await call(`/api/teacher/quizzes/${quiz.id}/questions/from-bank`, { cookie: teacher, body: { bankIds: [bankId] } })).status).toBe(409)

    // Another teacher of the subject could copy but not edit; here a foreign teacher sees nothing.
    expect((await call(`/api/teacher/question-bank/${bankId}`, { cookie: other, method: 'DELETE' })).status).toBe(404)
    await testDb().prepare(`UPDATE question_bank SET author_teacher_id = 'TCH-2015-011' WHERE id = ?1`).bind(bankId).run()
    expect((await call(`/api/teacher/question-bank/${bankId}`, { cookie: teacher, method: 'DELETE' })).status).toBe(409)
    await testDb().prepare(`UPDATE question_bank SET author_teacher_id = 'TCH-2011-004' WHERE id = ?1`).bind(bankId).run()
    expect((await call(`/api/teacher/question-bank/${bankId}`, { cookie: teacher, method: 'DELETE' })).status).toBe(204)

    // Nothing from the bank reaches a student.
    const priya = await studentCookie(PRIYA)
    for (const path of ['/api/student/quizzes', '/api/student/results', '/api/teacher/question-bank']) {
      const res = await call(path, { cookie: priya })
      if (res.status === 200) expect(JSON.stringify(res.json)).not.toContain('Wind triangle')
      else expect(res.status).toBe(401)
    }
  })
})

describe('results tables', () => {
  it('shows each student’s best released attempt and says why a cell is empty', async () => {
    const teacher = await teacherCookie()
    const quiz = await publishedQuiz(teacher, [SINGLE, SHORT], { title: 'Results table quiz', attemptsAllowed: 2, subjectId: 'sub-airlaw', passPercent: 50 })
    const [single, short] = quiz.questions
    const right = { [single.id]: { optionIds: [optionId(single, 'Class G')] } }
    const priya = await studentCookie(PRIYA)
    const first = await sit(priya, quiz.id, {}) // 0 of 6
    await call(`/api/teacher/quiz-attempts/${first.id}/answers/${short.id}`, { cookie: teacher, method: 'PUT', body: { points: 0 } })
    const second = await sit(priya, quiz.id, { ...right, [short.id]: { text: 'Odd east.' } })
    await call(`/api/teacher/quiz-attempts/${second.id}/answers/${short.id}`, { cookie: teacher, method: 'PUT', body: { points: 4 } }) // 6 of 6
    await sit(await studentCookie(THEO), quiz.id, { [short.id]: { text: 'Even west.' } }) // waiting to be marked

    expect((await call('/api/teacher/courses/crs-ppl/results', { cookie: await teacherCookie(OTHER_TEACHER) })).status).toBe(404)
    const table = await call('/api/teacher/courses/crs-ppl/results', { cookie: teacher })
    expect(table.status).toBe(200)
    const column = table.json.columns.find((c: { id: string }) => c.id === quiz.id)
    expect(column).toEqual(expect.objectContaining({ kind: 'QUIZ', title: 'Results table quiz', subjectName: 'Air Regulation', passPercent: 50, averagePercent: 100, resultCount: 1 }))
    expect(table.json.columns.some((c: { kind: string }) => c.kind === 'ASSIGNMENT')).toBe(true)
    const cell = (email: string) => {
      const row = table.json.rows.find((r: { studentName: string; studentId: string }) => r.studentId === ids[email])
      return row.cells[quiz.id]
    }
    const ids = Object.fromEntries(
      (await testDb().prepare(`SELECT id, email FROM students WHERE email IN (?1, ?2, ?3, ?4)`).bind(PRIYA.email, THEO.email, MAYA.email, SOFIA.email).all<{ id: string; email: string }>()).results.map((r) => [r.email, r.id]),
    )
    expect(cell(PRIYA.email)).toEqual({ state: 'RESULT', score: 6, maxScore: 6, percent: 100, passed: true, attempts: 2 })
    expect(cell(THEO.email)).toEqual(expect.objectContaining({ state: 'MARKING', percent: null, attempts: 1 }))
    expect(cell(MAYA.email)).toEqual(expect.objectContaining({ state: 'NOT_TAKEN', score: null, attempts: 0 }))
    expect(table.json.rows.some((r: { studentId: string }) => r.studentId === ids[SOFIA.email])).toBe(false)

    const csv = await call('/api/teacher/courses/crs-ppl/results.csv', { cookie: teacher })
    expect(csv.headers.get('content-type')).toContain('text/csv')
    expect(csv.headers.get('content-disposition')).toMatch(/attachment; filename=".+-results\.csv"/)
    const text = new TextDecoder().decode(csv.bytes)
    expect(text.split('\r\n')[0]).toContain('Quiz: Results table quiz (%)')
    expect(text).toMatch(/Being marked/)
    expect(text).toMatch(/Not taken/)

    // The office reads the same table; a student only their own results.
    const office = await call('/api/admin/courses/crs-ppl/results', { cookie: await adminCookie() })
    expect(office.json.rows.length).toBe(table.json.rows.length)
    expect((await call('/api/admin/courses/crs-nope/results', { cookie: await adminCookie() })).status).toBe(404)
    expect((await call('/api/admin/courses/crs-ppl/results', { cookie: teacher })).status).toBe(404)

    const mine = await call('/api/student/results', { cookie: priya })
    const ppl = mine.json.courses.find((c: { courseId: string }) => c.courseId === 'crs-ppl')
    expect(ppl.items.find((i: { id: string }) => i.id === quiz.id)).toEqual(expect.objectContaining({ kind: 'QUIZ', subjectName: 'Air Regulation', href: `/learn/quizzes/${quiz.id}`, cell: expect.objectContaining({ state: 'RESULT', percent: 100 }) }))
    expect(JSON.stringify(mine.json)).not.toContain('Theo')
    const sofia = await call('/api/student/results', { cookie: await studentCookie(SOFIA) })
    expect(sofia.json.courses.some((c: { courseId: string }) => c.courseId === 'crs-ppl')).toBe(false)
  })
})

describe('question statistics', () => {
  it('stays empty below three marked attempts, then counts full marks per question', async () => {
    const teacher = await teacherCookie()
    const quiz = await publishedQuiz(teacher, [SINGLE, NUMERIC])
    const [single, numeric] = quiz.questions
    const g = { optionIds: [optionId(single, 'Class G')] }
    await sit(await studentCookie(PRIYA), quiz.id, { [single.id]: g, [numeric.id]: { number: 245 } })
    await sit(await studentCookie(THEO), quiz.id, { [single.id]: g })
    let detail = (await call(`/api/teacher/quizzes/${quiz.id}`, { cookie: teacher })).json
    expect(detail.statistics).toEqual({ markedAttempts: 2, tooFew: true, questions: [], bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] })

    await sit(await studentCookie(MAYA), quiz.id, {})
    detail = (await call(`/api/teacher/quizzes/${quiz.id}`, { cookie: teacher })).json
    expect(detail.statistics.tooFew).toBe(false)
    expect(detail.statistics.markedAttempts).toBe(3)
    // Scores: 5/5 = 100%, 2/5 = 40%, 0/5 = 0%.
    expect(detail.statistics.bands).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    expect(detail.statistics.questions).toEqual([
      expect.objectContaining({ questionId: single.id, answered: 3, correctPercent: 67, averagePoints: 1.3 }),
      expect.objectContaining({ questionId: numeric.id, answered: 3, correctPercent: 33, averagePoints: 1 }),
    ])
  })
})
