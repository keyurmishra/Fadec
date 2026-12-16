import { AlertCircle, ArrowDown, ArrowLeft, ArrowUp, BookmarkPlus, Check, Copy, KeyRound, Library, Pencil, Plus, RotateCw, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import { Button, IconButton } from '../../components/Button'
import { Checkbox, Input, Select, Textarea } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/Toast'
import { Badge, EmptyState, Skeleton } from '../../components/ui'
import type { QuestionBankDTO, QuizKeyFixResultDTO, QuizQuestionAuthoringDTO, QuizReleasePolicy, TeacherQuizDetailDTO } from '../../contracts/quizzes'
import { QUIZ_STATISTICS_MINIMUM } from '../../contracts/quizzes'
import { cx } from '../../lib/cx'
import { parseNumber } from '../../lib/parse-number'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader, Panel, ProgressBar } from '../components/ui'
import { dateTimeLabel, fromDateTimeInput, toDateTimeInput } from './assessment-meta'
import { QuestionEditor } from './QuestionEditor'
import { ATTEMPT_STATUS_META, numericLabel, QUESTION_TYPE_META, QUIZ_STATUS_META, RELEASE_META } from './quiz-meta'

/** The quiz form's choices, from GET /api/teacher/quizzes. */
type PlacementOptions = { subjects: Array<{ id: string; name: string; courseIds: string[] }>; lectures: Array<{ id: string; title: string; courseId: string; published: boolean }> }

/*
  One quiz: its settings, its questions, the publish checklist and every
  attempt so far.

  Questions are editable only while the quiz is a draft; the server refuses
  edits after that, and the screen hides the controls rather than offering
  buttons that would fail. Every mutation returns the whole quiz, so the screen
  replaces its state with the server's answer instead of patching it locally.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: TeacherQuizDetailDTO } | { status: 'error'; error: string; code: number }

export function TeacherQuizDetail() {
  const { quizId = '' } = useParams()
  const toast = useToast()
  const navigate = useNavigate()
  const base = `/api/teacher/quizzes/${quizId}`

  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [formError, setFormError] = useState('')
  const [editing, setEditing] = useState<QuizQuestionAuthoringDTO | 'new' | null>(null)

  const [title, setTitle] = useState('')
  const [instructions, setInstructions] = useState('')
  const [opensAt, setOpensAt] = useState('')
  const [closesAt, setClosesAt] = useState('')
  const [duration, setDuration] = useState('')
  const [attempts, setAttempts] = useState('')
  const [pass, setPass] = useState('')
  const [release, setRelease] = useState<QuizReleasePolicy>('IMMEDIATE')
  const [shuffle, setShuffle] = useState(false)
  const [subjectId, setSubjectId] = useState('')
  const [lectureId, setLectureId] = useState('')
  const [placements, setPlacements] = useState<PlacementOptions | null>(null)

  const [confirmDelete, setConfirmDelete] = useState(false)
  const [fixing, setFixing] = useState<QuizQuestionAuthoringDTO | null>(null)
  const [banking, setBanking] = useState<QuizQuestionAuthoringDTO | null>(null)
  const [fromBank, setFromBank] = useState(false)

  useDocumentTitle(`${state.status === 'ready' ? state.data.title : 'Quiz'} · Teaching studio`)

  function hydrate(data: TeacherQuizDetailDTO) {
    setTitle(data.title)
    setInstructions(data.instructions)
    setOpensAt(toDateTimeInput(data.opensAt))
    setClosesAt(toDateTimeInput(data.closesAt))
    setDuration(String(data.durationMinutes))
    setAttempts(String(data.attemptsAllowed))
    setPass(String(data.passPercent))
    setRelease(data.releasePolicy)
    setShuffle(data.shuffleQuestions)
    setSubjectId(data.subjectId ?? '')
    setLectureId(data.lectureId ?? '')
    setFormError('')
  }

  useEffect(() => {
    let cancelled = false
    teacherApi.get<PlacementOptions>('/api/teacher/quizzes').then((res) => {
      if (!cancelled && res.ok) setPlacements({ subjects: res.data.subjects, lectures: res.data.lectures })
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    teacherApi.get<TeacherQuizDetailDTO>(base).then((res) => {
      if (cancelled) return
      if (!res.ok) return setState({ status: 'error', error: res.error, code: res.status })
      setState({ status: 'ready', data: res.data })
      hydrate(res.data)
    })
    return () => {
      cancelled = true
    }
  }, [base, reload])

  /** Run a mutation that answers with the whole quiz. Settings the teacher is typing are kept unless asked. */
  async function send(key: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown, rehydrate = false) {
    setBusy(key)
    setActionError('')
    const res =
      method === 'PATCH'
        ? await teacherApi.patch<TeacherQuizDetailDTO>(path, body ?? {})
        : method === 'DELETE'
          ? await teacherApi.del<TeacherQuizDetailDTO>(path)
          : method === 'PUT'
            ? await teacherApi.put<TeacherQuizDetailDTO>(path, body ?? {})
            : await teacherApi.post<TeacherQuizDetailDTO>(path, body ?? {})
    setBusy(null)
    if (!res.ok) {
      setActionError(res.error)
      return null
    }
    setState({ status: 'ready', data: res.data })
    if (rehydrate) hydrate(res.data)
    return res.data
  }

  async function saveSettings() {
    if (title.trim().length < 2) return setFormError('Give the quiz a title of at least 2 characters.')
    const opens = fromDateTimeInput(opensAt)
    const closes = fromDateTimeInput(closesAt)
    if (!opens || !closes) return setFormError('Set both an opening and a closing time.')
    if (Date.parse(closes) <= Date.parse(opens)) return setFormError('The quiz must close after it opens.')
    const minutes = Number(duration)
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) return setFormError('Set a time limit between 1 and 600 minutes.')
    const tries = Number(attempts)
    if (!Number.isInteger(tries) || tries < 1 || tries > 10) return setFormError('Allow between 1 and 10 attempts.')
    const passMark = Number(pass)
    if (!Number.isInteger(passMark) || passMark < 0 || passMark > 100) return setFormError('Set a pass mark from 0 to 100%.')
    setFormError('')
    const data = await send(
      'settings',
      'PATCH',
      base,
      {
        title: title.trim(),
        instructions: instructions.trim(),
        opensAt: opens,
        closesAt: closes,
        durationMinutes: minutes,
        attemptsAllowed: tries,
        passPercent: passMark,
        releasePolicy: release,
        shuffleQuestions: shuffle,
        subjectId: subjectId || null,
        lectureId: lectureId || null,
      },
      true,
    )
    if (data) toast('Quiz settings saved')
  }

  async function duplicate() {
    setBusy('duplicate')
    setActionError('')
    const res = await teacherApi.post<TeacherQuizDetailDTO>(`${base}/duplicate`, {})
    setBusy(null)
    if (!res.ok) return setActionError(res.error)
    toast('Copied into a new draft. Check its dates before publishing.')
    navigate(`/teach/quizzes/${res.data.id}`)
  }

  async function remove() {
    setBusy('delete')
    setActionError('')
    const res = await teacherApi.del<unknown>(base)
    setBusy(null)
    setConfirmDelete(false)
    if (!res.ok) return setActionError(res.error)
    toast('Draft quiz deleted')
    navigate('/teach/quizzes')
  }

  if (state.status === 'loading') {
    return (
      <div className="flex flex-col gap-6" role="status" aria-label="Loading quiz">
        <Skeleton className="h-24" />
        <div className="grid gap-6 xl:grid-cols-[1.7fr_1fr]">
          <Skeleton className="h-96" />
          <Skeleton className="h-72" />
        </div>
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <section className="flex flex-col gap-6">
        <Link to="/teach/quizzes" className="inline-flex items-center gap-2 text-[13px] text-muted hover:text-fg">
          <ArrowLeft className="size-4" aria-hidden />
          All quizzes
        </Link>
        <div className="flex flex-col gap-4 border border-line bg-surface p-6">
          <h1 className="font-display text-[26px]">{state.code === 404 ? 'This quiz is not in one of your courses' : 'The quiz could not be loaded'}</h1>
          <p role="alert" className="flex items-start gap-2.5 text-[14px] text-danger">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {state.error}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
            <Button to="/teach/quizzes" variant="ghost">
              Back to quizzes
            </Button>
          </div>
        </div>
      </section>
    )
  }

  const quiz = state.data
  const statusMeta = QUIZ_STATUS_META[quiz.status]
  const isPublished = quiz.status !== 'DRAFT'
  const closePassed = Date.parse(quiz.closesAt) <= Date.now()
  const unmet = quiz.publish.requirements.filter((r) => !r.satisfied)
  const submitted = quiz.attempts.filter((a) => a.status !== 'IN_PROGRESS')
  const sat = quiz.enrolledCount ? Math.round((quiz.studentCount / quiz.enrolledCount) * 100) : 0
  const passedCount = submitted.filter((a) => a.passed).length

  return (
    <section className="flex flex-col gap-6">
      <Link to="/teach/quizzes" className="inline-flex w-fit items-center gap-2 text-[13px] text-muted hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden />
        All quizzes
      </Link>

      <PageHeader
        eyebrow={quiz.courseTitle}
        title={quiz.title}
        description={`${quiz.questionCount} ${quiz.questionCount === 1 ? 'question' : 'questions'} · ${quiz.maxScore} marks · ${quiz.durationMinutes} min · pass ${quiz.passPercent}%`}
        actions={
          <>
            <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
            {isPublished && quiz.releasePolicy === 'MANUAL' && !quiz.releasedAt && (
              <Button size="sm" loading={busy === 'release'} onClick={() => send('release', 'POST', `${base}/release`).then((d) => d && toast('Results released to students'))}>
                Release results
              </Button>
            )}
            <Button variant="secondary" size="sm" icon={<Copy className="size-4" aria-hidden />} loading={busy === 'duplicate'} onClick={duplicate}>
              Duplicate
            </Button>
            {!isPublished && (
              <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
            {isPublished && quiz.status === 'CLOSED' && !closePassed && (
              <Button variant="secondary" size="sm" loading={busy === 'close'} onClick={() => send('close', 'POST', `${base}/reopen`).then((d) => d && toast('Quiz re-opened'))}>
                Reopen
              </Button>
            )}
            {isPublished && (quiz.status === 'OPEN' || quiz.status === 'SCHEDULED') && (
              <Button variant="secondary" size="sm" loading={busy === 'close'} onClick={() => send('close', 'POST', `${base}/close`).then((d) => d && toast('Quiz closed to new attempts'))}>
                Close early
              </Button>
            )}
            {isPublished ? (
              <Button
                variant="secondary"
                size="sm"
                loading={busy === 'publish'}
                disabled={quiz.attempts.length > 0}
                title={quiz.attempts.length ? 'Students have started this quiz, so it stays published.' : undefined}
                onClick={() => send('publish', 'POST', `${base}/unpublish`).then((d) => d && toast('Quiz returned to draft'))}
              >
                Unpublish
              </Button>
            ) : (
              <Button
                size="sm"
                loading={busy === 'publish'}
                disabled={!quiz.publish.canPublish}
                title={quiz.publish.canPublish ? undefined : 'Complete the publish checklist first'}
                onClick={() => send('publish', 'POST', `${base}/publish`).then((d) => d && toast('Quiz published to students'))}
              >
                Publish quiz
              </Button>
            )}
          </>
        }
      />

      {actionError && (
        <div role="alert" className="flex items-start gap-2.5 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[13.5px] text-danger">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="flex-1">{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="text-[12px] underline underline-offset-4">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.7fr_1fr]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel
            title="Questions"
            description={quiz.editable ? 'Add, edit and order the questions. They are fixed once the quiz is published.' : 'Published: the question set is fixed. Unpublish (before anyone starts) to change it.'}
            action={
              quiz.editable ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" icon={<Library className="size-4" aria-hidden />} onClick={() => setFromBank(true)}>
                    Add from bank
                  </Button>
                  <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing('new')}>
                    Add question
                  </Button>
                </div>
              ) : undefined
            }
          >
            {quiz.questions.length === 0 ? (
              <EmptyState className="border-0" title="No questions yet" body="Add single choice, multiple choice, true/false, numerical or short answer questions, or copy them from a subject’s question bank." />
            ) : (
              <ol className="flex flex-col divide-y divide-line">
                {quiz.questions.map((q, i) => (
                  <li key={q.id} className="flex flex-col gap-2.5 px-5 py-4">
                    <div className="flex flex-wrap items-start gap-3">
                      <span className="figures mt-0.5 text-[12px] text-muted">Q{i + 1}</span>
                      <p className="min-w-0 flex-1 text-[14px] leading-relaxed whitespace-pre-line">{q.prompt}</p>
                      <Badge>{QUESTION_TYPE_META[q.type].label}</Badge>
                      <span className="figures text-[12.5px] text-muted">
                        {q.points} {q.points === 1 ? 'pt' : 'pts'}
                      </span>
                    </div>
                    {q.options.length > 0 && (
                      <ul className="flex flex-col gap-1 pl-7">
                        {q.options.map((o) => {
                          const correct = q.correctOptionIds.includes(o.id)
                          return (
                            <li key={o.id} className={cx('flex items-center gap-2 text-[13px]', correct ? 'font-medium text-lime-ink' : 'text-muted')}>
                              {correct ? <Check className="size-3.5 shrink-0" aria-hidden /> : <span className="size-3.5 shrink-0" aria-hidden />}
                              {o.text}
                              {correct && <span className="sr-only"> (correct)</span>}
                            </li>
                          )
                        })}
                      </ul>
                    )}
                    {q.type === 'NUMERICAL' && q.numeric && (
                      <p className="flex items-center gap-2 pl-7 text-[13px] font-medium text-lime-ink">
                        <Check className="size-3.5 shrink-0" aria-hidden />
                        <span className="figures">{numericLabel(q.numeric)}</span>
                      </p>
                    )}
                    {q.type === 'SHORT_ANSWER' && q.modelAnswer && <p className="pl-7 text-[12.5px] text-muted">Marking guide: {q.modelAnswer}</p>}
                    {!quiz.editable && (
                      <div className="flex flex-wrap gap-1 pl-6">
                        {q.type !== 'SHORT_ANSWER' && (
                          <Button variant="ghost" size="sm" icon={<KeyRound className="size-4" aria-hidden />} disabled={busy !== null} onClick={() => setFixing(q)}>
                            Correct the key
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" icon={<BookmarkPlus className="size-4" aria-hidden />} disabled={busy !== null} onClick={() => setBanking(q)}>
                          Save to bank
                        </Button>
                      </div>
                    )}
                    {quiz.editable && (
                      <div className="flex flex-wrap gap-1 pl-6">
                        <IconButton aria-label={`Save question ${i + 1} to a question bank`} disabled={busy !== null} onClick={() => setBanking(q)}>
                          <BookmarkPlus className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton aria-label={`Move question ${i + 1} up`} disabled={i === 0 || busy !== null} onClick={() => send(`move-${q.id}`, 'POST', `/api/teacher/quiz-questions/${q.id}/move`, { direction: 'UP' })}>
                          <ArrowUp className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton
                          aria-label={`Move question ${i + 1} down`}
                          disabled={i === quiz.questions.length - 1 || busy !== null}
                          onClick={() => send(`move-${q.id}`, 'POST', `/api/teacher/quiz-questions/${q.id}/move`, { direction: 'DOWN' })}
                        >
                          <ArrowDown className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton aria-label={`Edit question ${i + 1}`} disabled={busy !== null} onClick={() => setEditing(q)}>
                          <Pencil className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton
                          aria-label={`Delete question ${i + 1}`}
                          disabled={busy !== null}
                          onClick={() => send(`del-${q.id}`, 'DELETE', `/api/teacher/quiz-questions/${q.id}`).then((d) => d && toast('Question deleted'))}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </IconButton>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <Panel title="Settings" description="When the quiz runs, how long each attempt lasts, and when results are shown.">
            <div className="flex flex-col gap-4 px-5 py-4">
              <Input label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
              <Textarea label="Instructions" optional rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Select label="Subject" optional value={subjectId} onChange={(e) => setSubjectId(e.target.value)} hint="Files the quiz under a subject, for filters and results.">
                  <option value="">No subject</option>
                  {(placements?.subjects ?? [])
                    .filter((sub) => sub.courseIds.includes(quiz.courseId) || sub.id === subjectId)
                    .map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                      </option>
                    ))}
                  {subjectId && !placements?.subjects.some((sub) => sub.id === subjectId) && <option value={subjectId}>{quiz.subjectName ?? 'Current subject'}</option>}
                </Select>
                <Select label="Lecture" optional value={lectureId} onChange={(e) => setLectureId(e.target.value)} hint="Students see the quiz at the end of this lecture.">
                  <option value="">No lecture</option>
                  {(placements?.lectures ?? [])
                    .filter((l) => l.courseId === quiz.courseId)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.title}
                        {l.published ? '' : ' (draft)'}
                      </option>
                    ))}
                  {lectureId && !placements?.lectures.some((l) => l.id === lectureId) && <option value={lectureId}>{quiz.lectureTitle ?? 'Current lecture'}</option>}
                </Select>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Input label="Opens" type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} />
                <Input label="Closes" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} />
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Input label="Time limit (min)" inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} />
                <Input label="Attempts allowed" inputMode="numeric" value={attempts} onChange={(e) => setAttempts(e.target.value)} />
                <Input label="Pass mark (%)" inputMode="numeric" value={pass} onChange={(e) => setPass(e.target.value)} />
              </div>
              <Select label="Results" value={release} onChange={(e) => setRelease(e.target.value as QuizReleasePolicy)} hint={RELEASE_META[release].description}>
                {(Object.keys(RELEASE_META) as QuizReleasePolicy[]).map((p) => (
                  <option key={p} value={p}>
                    {RELEASE_META[p].label}
                  </option>
                ))}
              </Select>
              <Checkbox label="Shuffle question order for each attempt" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />
              {formError && (
                <p role="alert" className="flex items-center gap-1.5 text-[13px] text-danger">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden />
                  {formError}
                </p>
              )}
              <div className="flex justify-end">
                <Button size="sm" loading={busy === 'settings'} onClick={saveSettings}>
                  Save settings
                </Button>
              </div>
            </div>
          </Panel>
        </div>

        <div className="flex flex-col gap-6">
          {!isPublished && (
            <Panel title="Publish checklist" description={quiz.publish.canPublish ? 'Every requirement is met.' : `${unmet.length} requirement${unmet.length === 1 ? '' : 's'} outstanding`}>
              <ul className="flex flex-col divide-y divide-line">
                {quiz.publish.requirements.map((r) => (
                  <li key={r.key} className="flex items-start gap-2.5 px-5 py-3">
                    <span
                      className={cx(
                        'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                        r.satisfied ? 'border-[rgb(47_107_79/0.4)] bg-lime-soft text-lime-ink' : 'border-line-strong text-faint',
                      )}
                      aria-hidden
                    >
                      {r.satisfied ? <Check className="size-2.5" strokeWidth={3} /> : <X className="size-2.5" />}
                    </span>
                    <span className="flex flex-col gap-0.5">
                      <span className={cx('text-[13px]', r.satisfied ? 'text-muted' : 'font-medium text-fg')}>
                        {r.label}
                        <span className="sr-only">{r.satisfied ? ' — met' : ' — not met'}</span>
                      </span>
                      {!r.satisfied && r.detail && <span className="text-[11.5px] text-muted">{r.detail}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel
            title="Results"
            description={
              quiz.releasePolicy === 'MANUAL'
                ? quiz.releasedAt
                  ? `Released to students ${dateTimeLabel(quiz.releasedAt)}. Results marked later show straight away.`
                  : 'Held back: students see their results when you press “Release results”.'
                : 'Against every enrolment on the course.'
            }
          >
            <div className="flex flex-col gap-3 px-5 py-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] text-muted">Students who have sat it</span>
                <span className="figures text-[13px]">
                  {quiz.studentCount} of {quiz.enrolledCount}
                </span>
              </div>
              <ProgressBar value={sat} />
              <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3">
                {[
                  { k: 'Attempts', v: String(quiz.attemptCount) },
                  { k: 'To mark', v: String(quiz.toMarkCount) },
                  { k: 'Average', v: quiz.averagePercent === null ? '—' : `${quiz.averagePercent}%` },
                  { k: 'Passed', v: String(passedCount) },
                ].map((s) => (
                  <div key={s.k} className="flex flex-col gap-0.5">
                    <dt className="text-[11.5px] text-muted">{s.k}</dt>
                    <dd className="figures text-[19px] leading-none font-semibold">{s.v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Panel>

          <Panel title="Attempts" description={quiz.attempts.length ? 'Waiting to mark first, then newest.' : 'Nobody has started yet.'}>
            {quiz.attempts.length === 0 ? (
              <p className="px-5 py-4 text-[13px] text-muted">Students take quizzes from the student portal. Each attempt appears here as soon as it starts.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {quiz.attempts.map((a) => {
                  const meta = ATTEMPT_STATUS_META[a.status]
                  return (
                    <li key={a.id} className="flex flex-wrap items-center gap-2 px-5 py-3">
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <Link to={`/teach/quizzes/${quiz.id}/attempts/${a.id}`} className="truncate text-[13.5px] font-medium underline decoration-transparent underline-offset-4 hover:decoration-amber">
                          {a.studentName}
                        </Link>
                        <span className="text-[11.5px] text-muted">
                          Attempt {a.attemptNumber} · {a.submittedAt ? dateTimeLabel(a.submittedAt) : `started ${dateTimeLabel(a.startedAt)}`}
                          {a.autoSubmitted ? ' · timed out' : ''}
                        </span>
                      </span>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      <span className="figures w-14 text-right text-[13px]">{a.score === null ? '—' : `${a.score}/${a.maxScore}`}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </Panel>

          <StatisticsPanel quiz={quiz} />

          {quiz.keyChanges.length > 0 && (
            <Panel title="Key corrections" description="Each correction rescored every attempt that had the question.">
              <ul className="flex flex-col divide-y divide-line">
                {quiz.keyChanges.map((k) => (
                  <li key={k.id} className="flex flex-col gap-0.5 px-5 py-3 text-[12.5px]">
                    <span className="font-medium text-fg">{k.questionPrompt}</span>
                    <span className="text-muted">
                      {k.teacherName} · {dateTimeLabel(k.at)} · {k.changedAttempts} {k.changedAttempts === 1 ? 'score' : 'scores'} changed
                    </span>
                    <span className="text-muted">Reason: {k.reason}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <div className="flex flex-col gap-1.5 border border-line bg-surface px-5 py-4 text-[12px] text-muted">
            <span>Created {dateTimeLabel(quiz.createdAt)}</span>
            {quiz.publishedAt && <span>Published {dateTimeLabel(quiz.publishedAt)}</span>}
            <span>Updated {dateTimeLabel(quiz.updatedAt)}</span>
          </div>
        </div>
      </div>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this draft quiz?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)} disabled={busy === 'delete'}>
              Keep it
            </Button>
            <Button variant="danger" loading={busy === 'delete'} onClick={remove}>
              Delete quiz
            </Button>
          </>
        }
      >
        <p className="text-[14px] leading-relaxed">
          “{quiz.title}” and its {quiz.questionCount} {quiz.questionCount === 1 ? 'question' : 'questions'} will be removed. Students have never seen it, so no results are lost. This cannot be undone.
        </p>
      </Modal>

      {fixing && (
        <KeyFixDialog
          question={fixing}
          onClose={() => setFixing(null)}
          onDone={(result) => {
            setState({ status: 'ready', data: result.quiz })
            setFixing(null)
            toast(result.changedAttempts ? `Key corrected: ${result.changedAttempts} ${result.changedAttempts === 1 ? 'score' : 'scores'} changed` : 'Key corrected: no scores changed')
          }}
        />
      )}

      {banking && (
        <SaveToBankDialog
          question={banking}
          defaultSubjectId={quiz.subjectId}
          subjects={(placements?.subjects ?? []).filter((sub) => sub.courseIds.includes(quiz.courseId))}
          onClose={() => setBanking(null)}
          onDone={(subjectName) => {
            setBanking(null)
            toast(`Copied to the ${subjectName} question bank`)
          }}
        />
      )}

      {fromBank && (
        <FromBankDialog
          quizId={quiz.id}
          defaultSubjectId={quiz.subjectId}
          onClose={() => setFromBank(false)}
          onDone={(data, added) => {
            setState({ status: 'ready', data })
            setFromBank(false)
            toast(`${added} ${added === 1 ? 'question' : 'questions'} copied from the bank`)
          }}
        />
      )}

      {editing && (
        <QuestionEditor
          question={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (input) => {
            const isNew = editing === 'new'
            const res = isNew ? await teacherApi.post<TeacherQuizDetailDTO>(`${base}/questions`, input) : await teacherApi.put<TeacherQuizDetailDTO>(`/api/teacher/quiz-questions/${editing.id}`, input)
            if (!res.ok) return res.fieldErrors ? Object.values(res.fieldErrors)[0] : res.error
            setState({ status: 'ready', data: res.data })
            setEditing(null)
            toast(isNew ? 'Question added' : 'Question saved')
            return null
          }}
        />
      )}
    </section>
  )
}

/** Per-question figures and the score spread, once enough attempts are marked. */
function StatisticsPanel({ quiz }: { quiz: TeacherQuizDetailDTO }) {
  const stats = quiz.statistics
  const most = Math.max(1, ...stats.bands)
  return (
    <Panel title="Question statistics" description={`Over handed-in attempts with every answer marked: ${stats.markedAttempts} so far.`}>
      {stats.tooFew ? (
        <p className="px-5 py-4 text-[13px] text-muted">
          Shown once {QUIZ_STATISTICS_MINIMUM} attempts are fully marked. Fewer would say little, and could point to one student.
        </p>
      ) : (
        <div className="flex flex-col gap-4 px-5 py-4">
          <div className="flex flex-col gap-2">
            <span className="text-[12px] font-medium text-muted">Scores, in bands of 10%</span>
            <div className="flex h-24 items-end gap-1" role="img" aria-label={`Score spread: ${stats.bands.map((n, i) => `${i * 10}–${i === 9 ? 100 : i * 10 + 9}%: ${n}`).join(', ')}`}>
              {stats.bands.map((n, i) => (
                <div key={i} className="flex flex-1 flex-col items-center gap-1">
                  <div className="w-full bg-amber" style={{ height: `${Math.round((n / most) * 72)}px` }} />
                  <span className="figures text-[10px] text-muted">{i * 10}</span>
                </div>
              ))}
            </div>
          </div>
          <table className="w-full text-[12.5px]">
            <caption className="sr-only">Share of marked answers that earned full points, by question</caption>
            <thead>
              <tr className="text-left text-[11.5px] text-muted">
                <th className="py-1.5 pr-2 font-semibold">Question</th>
                <th className="py-1.5 pr-2 text-right font-semibold">Full marks</th>
                <th className="py-1.5 text-right font-semibold">Average</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {stats.questions.map((q) => (
                <tr key={q.questionId}>
                  <td className="py-1.5 pr-2">
                    <span className="figures text-muted">Q{q.position}</span> <span className="line-clamp-1">{q.prompt}</span>
                  </td>
                  <td className={cx('figures py-1.5 pr-2 text-right', q.correctPercent < 50 && 'font-semibold text-danger')}>{q.correctPercent}%</td>
                  <td className="figures py-1.5 text-right">
                    {q.averagePoints}/{q.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11.5px] text-muted">Questions under 50% are highlighted: worth checking the key or the wording.</p>
        </div>
      )}
    </Panel>
  )
}

/** Correct the key of a published question, then rescore every attempt. */
function KeyFixDialog({ question, onClose, onDone }: { question: QuizQuestionAuthoringDTO; onClose: () => void; onDone: (result: QuizKeyFixResultDTO) => void }) {
  const [correct, setCorrect] = useState<string[]>(question.correctOptionIds)
  const [value, setValue] = useState(question.numeric ? String(question.numeric.value) : '')
  const [tolerance, setTolerance] = useState(question.numeric ? String(question.numeric.tolerance) : '0')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const multiple = question.type === 'MULTIPLE_CHOICE'

  async function save() {
    if (reason.trim().length < 5) return setError('Give a short reason, at least 5 characters.')
    let body: Record<string, unknown>
    if (question.type === 'NUMERICAL') {
      const v = parseNumber(value)
      const t = tolerance.trim() === '' ? 0 : parseNumber(tolerance)
      if (v === null) return setError('Enter the correct value as a number.')
      if (t === null || t < 0) return setError('Enter the tolerance as zero or a positive number.')
      body = { numericValue: v, tolerance: t, reason: reason.trim() }
    } else {
      if (!correct.length) return setError('Mark the correct option.')
      body = { correctIndexes: question.options.flatMap((o, i) => (correct.includes(o.id) ? [i] : [])), reason: reason.trim() }
    }
    setSaving(true)
    setError('')
    const res = await teacherApi.post<QuizKeyFixResultDTO>(`/api/teacher/quiz-questions/${question.id}/key`, body)
    setSaving(false)
    if (!res.ok) return setError(res.fieldErrors ? Object.values(res.fieldErrors)[0] : res.error)
    onDone(res.data)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Correct the answer key"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving}>
            Correct and rescore
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[14px] leading-relaxed whitespace-pre-line">{question.prompt}</p>
        {question.type === 'NUMERICAL' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={`Correct value${question.numeric?.unit ? ` (${question.numeric.unit})` : ''}`} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            <Input label="Tolerance (±)" inputMode="decimal" value={tolerance} onChange={(e) => setTolerance(e.target.value)} />
          </div>
        ) : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">The correct {multiple ? 'options' : 'option'}</legend>
            {question.options.map((o) => (
              <Checkbox
                key={o.id}
                label={o.text}
                checked={correct.includes(o.id)}
                onChange={(e) => setCorrect((ids) => (multiple ? (e.target.checked ? [...ids, o.id] : ids.filter((id) => id !== o.id)) : e.target.checked ? [o.id] : []))}
              />
            ))}
          </fieldset>
        )}
        <Textarea label="Reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} hint="Kept in the quiz’s history. Students see that their mark changed, not the reason." />
        <p className="text-[12.5px] text-muted">Every handed-in attempt is rescored from what the student answered. Scores you overrode by hand stay as they are. The question’s wording and options do not change.</p>
        {error && (
          <p role="alert" className="flex items-center gap-1.5 text-[13px] text-danger">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}

/** Copy one question into a subject's bank. */
function SaveToBankDialog({
  question,
  subjects,
  defaultSubjectId,
  onClose,
  onDone,
}: {
  question: QuizQuestionAuthoringDTO
  subjects: Array<{ id: string; name: string }>
  defaultSubjectId: string | null
  onClose: () => void
  onDone: (subjectName: string) => void
}) {
  const [subjectId, setSubjectId] = useState(defaultSubjectId && subjects.some((s) => s.id === defaultSubjectId) ? defaultSubjectId : (subjects[0]?.id ?? ''))
  const [topic, setTopic] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function save() {
    if (!subjectId) return setError('Choose a subject.')
    setSaving(true)
    setError('')
    const res = await teacherApi.post<unknown>(`/api/teacher/quiz-questions/${question.id}/save-to-bank`, { subjectId, topic: topic.trim() })
    setSaving(false)
    if (!res.ok) return setError(res.fieldErrors ? Object.values(res.fieldErrors)[0] : res.error)
    onDone(subjects.find((s) => s.id === subjectId)?.name ?? 'subject')
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Save to a question bank"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!subjects.length}>
            Save a copy
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[14px] leading-relaxed whitespace-pre-line">{question.prompt}</p>
        {subjects.length === 0 ? (
          <p className="text-[13px] text-muted">This course has no subjects linked to it, so there is no bank to save into. Link a subject to the course on the Subjects page first.</p>
        ) : (
          <>
            <Select label="Subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Input label="Topic" optional placeholder="For example: Fronts" value={topic} onChange={(e) => setTopic(e.target.value)} />
            <p className="text-[12.5px] text-muted">The bank keeps a copy. Editing it there never changes this quiz.</p>
          </>
        )}
        {error && (
          <p role="alert" className="flex items-center gap-1.5 text-[13px] text-danger">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}

/** Pick questions from a subject's bank and copy them onto the end of this draft. */
function FromBankDialog({ quizId, defaultSubjectId, onClose, onDone }: { quizId: string; defaultSubjectId: string | null; onClose: () => void; onDone: (quiz: TeacherQuizDetailDTO, added: number) => void }) {
  const [subjectId, setSubjectId] = useState(defaultSubjectId ?? '')
  const [bank, setBank] = useState<QuestionBankDTO | null>(null)
  const [loadError, setLoadError] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    setBank(null)
    setLoadError('')
    teacherApi.get<QuestionBankDTO>(`/api/teacher/question-bank${subjectId ? `?subjectId=${encodeURIComponent(subjectId)}` : ''}`).then((res) => {
      if (cancelled) return
      if (!res.ok) return setLoadError(res.error)
      setBank(res.data)
      if (!subjectId && res.data.subjects[0]) setSubjectId(res.data.subjects[0].id)
    })
    return () => {
      cancelled = true
    }
  }, [subjectId])

  const items = bank && subjectId ? bank.items.filter((i) => i.subjectId === subjectId) : []

  async function save() {
    if (!chosen.length) return setError('Tick at least one question.')
    setSaving(true)
    setError('')
    const res = await teacherApi.post<{ quiz: TeacherQuizDetailDTO; added: number }>(`/api/teacher/quizzes/${quizId}/questions/from-bank`, { bankIds: chosen })
    setSaving(false)
    if (!res.ok) return setError(res.fieldErrors ? Object.values(res.fieldErrors)[0] : res.error)
    onDone(res.data.quiz, res.data.added)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Add from a question bank"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!chosen.length}>
            {chosen.length ? `Copy ${chosen.length} into the quiz` : 'Copy into the quiz'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {bank && bank.subjects.length > 0 && (
          <Select
            label="Subject"
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value)
              setChosen([])
            }}
          >
            {bank.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.questionCount})
              </option>
            ))}
          </Select>
        )}
        {loadError && (
          <p role="alert" className="text-[13px] text-danger">
            {loadError}
          </p>
        )}
        {!bank && !loadError && <Skeleton className="h-32" />}
        {bank && bank.subjects.length === 0 && <p className="text-[13px] text-muted">None of your courses has a subject linked yet, so there is no bank to copy from.</p>}
        {bank && subjectId && items.length === 0 && (
          <p className="text-[13px] text-muted">
            This subject’s bank is empty. Add questions on the <Link to="/teach/question-bank" className="underline underline-offset-4">Question bank</Link> page, or save them from a quiz.
          </p>
        )}
        {items.length > 0 && (
          <ul className="flex max-h-[50vh] flex-col divide-y divide-line overflow-y-auto border border-line">
            {items.map((item) => (
              <li key={item.id} className="px-3 py-2">
                <Checkbox
                  checked={chosen.includes(item.id)}
                  onChange={(e) => setChosen((ids) => (e.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id)))}
                  label={
                    <span className="flex flex-col gap-0.5">
                      <span className="text-[13.5px]">{item.prompt}</span>
                      <span className="text-[11.5px] text-muted">
                        {QUESTION_TYPE_META[item.type].label} · {item.points} {item.points === 1 ? 'pt' : 'pts'}
                        {item.topic ? ` · ${item.topic}` : ''}
                      </span>
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        )}
        <p className="text-[12.5px] text-muted">Questions are copied onto the end of the quiz. Editing them here never changes the bank.</p>
        {error && (
          <p role="alert" className="flex items-center gap-1.5 text-[13px] text-danger">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
