import { Archive, ArchiveRestore, ArrowLeft, Pencil, Search, UserMinus, Users } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'

import { fmtDateTime } from '../account/format'
import { Button } from '../components/Button'
import { Checkbox, FormError, Input, Select, Textarea } from '../components/Field'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { Badge, Card, EmptyState, Kicker, Skeleton } from '../components/ui'
import type { AdminCourseDetailDTO, AdminCourseListDTO, CourseEnrolmentDTO, EnrolResultDTO, EnrolmentEventDTO, StudentOptionDTO } from '../contracts/enrolment'
import { authApi } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { CourseForm } from './Courses'
import { ProgressCharts } from '../components/ProgressCharts'
import { ResultsTable } from '../components/ResultsTable'
import type { CourseResultsDTO } from '../contracts/quizzes'
import type { AdminCourseAttendanceDTO } from '../contracts/attendance'
import { SESSION_KIND_LABEL, registerBadge, dayHeading, timeRange } from '../lib/attendance-meta'
import { COURSE_STATUS_LABEL, COURSE_STATUS_TONE, LEVEL_LABEL } from './labels'

/*
  /admin/courses/:id: one course's details, its students and their enrolment
  history. Enrol by searching for students or a whole cohort at once; withdraw
  one student at a time, with an optional reason kept in the history.
*/
type Load = { status: 'loading' } | { status: 'missing' } | { status: 'error'; error: string } | { status: 'ready'; course: AdminCourseDetailDTO }

const EVENT_LABEL: Record<EnrolmentEventDTO['kind'], string> = { ENROLLED: 'Enrolled', WITHDRAWN: 'Withdrawn', REENROLLED: 'Re-enrolled' }

export function AdminCourseDetail() {
  const { id = '' } = useParams()
  const toast = useToast()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [editing, setEditing] = useState<AdminCourseListDTO | null>(null)
  const [withdrawing, setWithdrawing] = useState<CourseEnrolmentDTO | null>(null)
  const [archiving, setArchiving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [showWithdrawn, setShowWithdrawn] = useState(false)
  useDocumentTitle(load.status === 'ready' ? `${load.course.title} · Courses` : 'Course · Academy admin')

  const fetchCourse = useCallback(async () => {
    const res = await authApi.get<AdminCourseDetailDTO>(`/api/admin/courses/${encodeURIComponent(id)}`)
    if (res.ok) setLoad({ status: 'ready', course: res.data })
    else setLoad(res.status === 404 ? { status: 'missing' } : { status: 'error', error: res.error })
  }, [id])

  useEffect(() => {
    fetchCourse()
  }, [fetchCourse])

  const back = (
    <Link to="/admin/courses" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-fg">
      <ArrowLeft className="size-4" aria-hidden />
      All courses
    </Link>
  )

  if (load.status === 'loading') return <Skeleton className="h-96" />
  if (load.status !== 'ready')
    return (
      <div className="flex flex-col gap-6">
        {back}
        {load.status === 'missing' ? <EmptyState title="Course not found" body="It may have been mistyped in the address." /> : <FormError>{load.error}</FormError>}
      </div>
    )

  const course = load.course
  const archived = course.status === 'ARCHIVED'
  const active = course.enrolments.filter((e) => e.status === 'ACTIVE')
  const withdrawn = course.enrolments.filter((e) => e.status === 'WITHDRAWN')
  const shown = showWithdrawn ? course.enrolments : active

  async function openEdit() {
    setBusy(true)
    const res = await authApi.get<AdminCourseListDTO>('/api/admin/courses')
    setBusy(false)
    if (!res.ok) return toast(res.error)
    setEditing(res.data)
  }

  async function setArchived(value: boolean) {
    setBusy(true)
    const res = await authApi.post<AdminCourseDetailDTO>(`/api/admin/courses/${course.id}/archive`, { archived: value })
    setBusy(false)
    setArchiving(false)
    if (!res.ok) return toast(res.error)
    setLoad({ status: 'ready', course: res.data })
    toast(value ? 'Course archived' : `Restored as ${COURSE_STATUS_LABEL[res.data.status].toLowerCase()}`)
  }

  return (
    <div className="flex flex-col gap-8">
      {back}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex max-w-[70ch] flex-col gap-2">
          <Kicker>
            {course.category} · {LEVEL_LABEL[course.level]}
          </Kicker>
          <h1 className="font-display text-[34px] leading-tight">{course.title}</h1>
          <p className="text-[14px] text-muted">{course.summary}</p>
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <Badge tone={COURSE_STATUS_TONE[course.status]}>{COURSE_STATUS_LABEL[course.status]}</Badge>
            Taught by {course.instructor.name} · created {fmtDateTime(course.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!archived && (
            <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} loading={busy && !archiving} onClick={openEdit}>
              Edit
            </Button>
          )}
          {archived ? (
            <Button icon={<ArchiveRestore className="size-4" aria-hidden />} loading={busy} onClick={() => setArchived(false)}>
              Restore
            </Button>
          ) : (
            <Button variant="secondary" icon={<Archive className="size-4" aria-hidden />} onClick={() => setArchiving(true)}>
              Archive
            </Button>
          )}
        </div>
      </div>

      {archived && (
        <Card className="p-4 text-[13.5px]">
          Archived: hidden from students and from changes. Restoring brings it back unpublished, for {course.instructor.name} to publish again.
        </Card>
      )}
      {!archived && course.status !== 'PUBLISHED' && (
        <p className="text-[13px] text-muted">Enrolled students see this course once {course.instructor.name} publishes it from the teaching studio.</p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-[22px] leading-tight">
              Students <span className="figures text-[16px] text-muted">({active.length})</span>
            </h2>
            {withdrawn.length > 0 && (
              <label className="inline-flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={showWithdrawn} onChange={(e) => setShowWithdrawn(e.target.checked)} className="size-4 accent-[#0f2137]" />
                Show withdrawn ({withdrawn.length})
              </label>
            )}
          </div>
          {shown.length === 0 ? (
            <EmptyState icon={<Users className="size-5" aria-hidden />} title="Nobody enrolled yet" body={archived ? 'Restore the course to enrol students.' : 'Search for students or enrol a cohort.'} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line text-[11px] tracking-[0.12em] text-muted uppercase">
                    <th className="py-2 pr-3 font-semibold">Student</th>
                    <th className="py-2 pr-3 font-semibold">Cohort</th>
                    <th className="py-2 pr-3 font-semibold">Since</th>
                    <th className="py-2 font-semibold">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((e) => (
                    <tr key={e.studentId} className="border-b border-line align-top">
                      <td className="py-2.5 pr-3">
                        <span className="block font-medium">{e.name}</span>
                        <span className="block text-muted">
                          {e.studentNo ?? 'No student number'} · {e.email}
                        </span>
                        {!e.hasAccount && <span className="block text-[12px] text-amber-ink">No active account</span>}
                      </td>
                      <td className="py-2.5 pr-3">{e.cohort}</td>
                      <td className="py-2.5 pr-3 text-muted">
                        {e.status === 'ACTIVE' ? fmtDateTime(e.statusChangedAt ?? e.enrolledAt) : <Badge>Withdrawn</Badge>}
                      </td>
                      <td className="py-2.5 text-right">
                        {e.status === 'ACTIVE' && !archived && (
                          <Button size="sm" variant="ghost" icon={<UserMinus className="size-3.5" aria-hidden />} onClick={() => setWithdrawing(e)}>
                            Withdraw
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="flex flex-col gap-6">
          {!archived && <EnrolPanel course={course} onEnrolled={(next) => setLoad({ status: 'ready', course: next })} />}
          <Card className="flex flex-col gap-3 p-5">
            <h2 className="font-display text-[22px] leading-tight">History</h2>
            {course.history.length === 0 ? (
              <p className="text-[13px] text-muted">No enrolment changes recorded yet.</p>
            ) : (
              <ol className="flex max-h-[420px] flex-col divide-y divide-line overflow-y-auto border-y border-line text-[13px]">
                {course.history.map((h) => (
                  <li key={h.id} className="flex flex-col gap-0.5 py-2">
                    <span>
                      <span className="font-medium">{EVENT_LABEL[h.kind]}</span> · {h.studentName}
                    </span>
                    {h.note && <span className="text-muted">{h.note}</span>}
                    <span className="text-[12px] text-muted">
                      {h.actorEmail ?? 'System'}, {fmtDateTime(h.at)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      <CourseAttendance courseId={course.id} />
      <CourseResults courseId={course.id} />

      {editing && (
        <CourseForm
          course={course}
          instructors={editing.instructors}
          categories={editing.categories}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            setEditing(null)
            setLoad({ status: 'ready', course: next })
            toast('Course saved')
          }}
        />
      )}
      {withdrawing && (
        <WithdrawModal
          courseId={course.id}
          enrolment={withdrawing}
          onClose={() => setWithdrawing(null)}
          onDone={(next) => {
            setWithdrawing(null)
            setLoad({ status: 'ready', course: next })
            toast(`${withdrawing.name} withdrawn. Their work is kept.`)
          }}
        />
      )}
      {archiving && (
        <Modal
          open
          onClose={() => setArchiving(false)}
          title={`Archive ${course.title}?`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setArchiving(false)}>
                Cancel
              </Button>
              <Button loading={busy} onClick={() => setArchived(true)}>
                Archive
              </Button>
            </>
          }
        >
          <p className="text-[13.5px]">
            Its {active.length} enrolled student{active.length === 1 ? '' : 's'} stop seeing it, its assignments and its quizzes. Nothing is deleted: submissions,
            marks and attempts stay, and you can restore the course later.
          </p>
        </Modal>
      )}
    </div>
  )
}

function WithdrawModal({ courseId, enrolment, onClose, onDone }: { courseId: string; enrolment: CourseEnrolmentDTO; onClose: () => void; onDone: (c: AdminCourseDetailDTO) => void }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    const res = await authApi.post<AdminCourseDetailDTO>(`/api/admin/courses/${courseId}/enrolments/${encodeURIComponent(enrolment.studentId)}/withdraw`, { note })
    setSaving(false)
    if (res.ok) return onDone(res.data)
    setError(res.fieldErrors?.note ?? res.error)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Withdraw ${enrolment.name}?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="withdraw-form" loading={saving}>
            Withdraw
          </Button>
        </>
      }
    >
      <form id="withdraw-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p className="text-[13.5px]">They lose access to this course’s assignments and quizzes straight away. Their submissions, marks and attempts are kept, and re-enrolling restores access.</p>
        <Textarea label="Reason" optional rows={2} value={note} error={error} onChange={(e) => setNote(e.target.value)} />
      </form>
    </Modal>
  )
}

function EnrolPanel({ course, onEnrolled }: { course: AdminCourseDetailDTO; onEnrolled: (c: AdminCourseDetailDTO) => void }) {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<StudentOptionDTO[] | null>(null)
  const [searchError, setSearchError] = useState('')
  const [picked, setPicked] = useState<Map<string, string>>(new Map())
  const [cohort, setCohort] = useState('')
  const [saving, setSaving] = useState<'students' | 'cohort' | null>(null)
  const [error, setError] = useState('')
  const cohorts = course.cohorts.filter((c) => c.notEnrolled > 0)

  // Search as the admin types, a moment after they stop.
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) {
      setResults(null)
      return
    }
    let live = true
    const timer = setTimeout(async () => {
      const res = await authApi.get<{ items: StudentOptionDTO[] }>(`/api/admin/students?q=${encodeURIComponent(term)}`)
      if (!live) return
      if (res.ok) {
        setResults(res.data.items)
        setSearchError('')
      } else setSearchError(res.error)
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q])

  async function enrol(body: { studentIds?: string[]; cohort?: string }, which: 'students' | 'cohort') {
    setSaving(which)
    setError('')
    const res = await authApi.post<EnrolResultDTO>(`/api/admin/courses/${course.id}/enrolments`, body)
    setSaving(null)
    if (!res.ok) return setError(res.fieldErrors?.studentIds ?? res.fieldErrors?.cohort ?? res.error)
    const { enrolled, reenrolled, alreadyActive } = res.data
    const parts = [enrolled && `${enrolled} enrolled`, reenrolled && `${reenrolled} re-enrolled`, alreadyActive && `${alreadyActive} already on the course`].filter(Boolean)
    toast(parts.join(', ') || 'No change')
    setPicked(new Map())
    setCohort('')
    setQ('')
    onEnrolled(res.data.detail)
  }

  const toggle = (s: StudentOptionDTO) =>
    setPicked((prev) => {
      const next = new Map(prev)
      if (next.has(s.studentId)) next.delete(s.studentId)
      else next.set(s.studentId, s.name)
      return next
    })

  return (
    <Card className="flex flex-col gap-4 p-5">
      <h2 className="font-display text-[22px] leading-tight">Enrol students</h2>
      <Input
        label="Find students"
        hint="Name, email, student number or cohort"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
      />
      {searchError && <FormError>{searchError}</FormError>}
      {results && results.length === 0 && <p className="text-[13px] text-muted">No student matches “{q.trim()}”.</p>}
      {results && results.length > 0 && (
        <ul className="flex max-h-64 flex-col divide-y divide-line overflow-y-auto border-y border-line">
          {results.map((s) => {
            const already = s.activeCourseIds.includes(course.id)
            return (
              <li key={s.studentId} className="py-1.5">
                <Checkbox
                  label={
                    <span className="flex flex-col text-[13px] leading-snug">
                      <span className="font-medium">{s.name}</span>
                      <span className="text-muted">
                        {s.studentNo ?? 'No number'} · {s.cohort}
                        {already ? ' · already enrolled' : ''}
                      </span>
                    </span>
                  }
                  checked={already || picked.has(s.studentId)}
                  disabled={already}
                  onChange={() => toggle(s)}
                />
              </li>
            )
          })}
        </ul>
      )}
      {!results && q.trim().length < 2 && (
        <p className="flex items-center gap-1.5 text-[12.5px] text-muted">
          <Search className="size-3.5" aria-hidden />
          Type at least two characters to search.
        </p>
      )}
      <Button disabled={picked.size === 0} loading={saving === 'students'} onClick={() => enrol({ studentIds: [...picked.keys()] }, 'students')} className="self-start">
        {picked.size ? `Enrol ${picked.size} selected` : 'Enrol selected'}
      </Button>

      <div className="flex flex-col gap-3 border-t border-line pt-4">
        {cohorts.length ? (
          <>
            <Select label="Or enrol a whole cohort" value={cohort} onChange={(e) => setCohort(e.target.value)}>
              <option value="">Choose a cohort</option>
              {cohorts.map((c) => (
                <option key={c.cohort} value={c.cohort}>
                  {c.cohort} ({c.notEnrolled} not on this course)
                </option>
              ))}
            </Select>
            <Button variant="secondary" disabled={!cohort} loading={saving === 'cohort'} onClick={() => enrol({ cohort }, 'cohort')} className="self-start">
              Enrol cohort
            </Button>
          </>
        ) : (
          <p className="text-[13px] text-muted">Every cohort is already on this course.</p>
        )}
      </div>
      {error && <FormError>{error}</FormError>}
    </Card>
  )
}

/** Attendance and monthly progress on this course, with every register a click away for correction. */
function CourseAttendance({ courseId }: { courseId: string }) {
  const [data, setData] = useState<AdminCourseAttendanceDTO | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    authApi.get<AdminCourseAttendanceDTO>(`/api/admin/courses/${encodeURIComponent(courseId)}/attendance`).then((res) => {
      if (cancelled) return
      if (res.ok) setData(res.data)
      else setError(res.error)
    })
    return () => {
      cancelled = true
    }
  }, [courseId])

  return (
    <section className="flex flex-col gap-5 border-t border-line pt-8" aria-labelledby="attendance-heading">
      <div className="flex flex-col gap-1">
        <h2 id="attendance-heading" className="font-display text-[26px] leading-tight">
          Attendance and progress
        </h2>
        <p className="text-[13.5px] text-muted">Counted from saved registers, published marks, released quiz results and completed lectures. Late counts as attended; excused absences are left out.</p>
      </div>
      {error && (
        <p role="alert" className="text-[14px] text-danger">
          {error}
        </p>
      )}
      {!data && !error && <Skeleton className="h-72" />}
      {data && (
        <>
          <ProgressCharts performance={data.performance} />
          <div className="grid gap-6 xl:grid-cols-2">
            <Card className="flex flex-col">
              <h3 className="border-b border-line px-5 py-3 text-[13.5px] font-medium">Students</h3>
              {data.students.length === 0 ? (
                <p className="px-5 py-4 text-[13px] text-muted">Nobody is enrolled.</p>
              ) : (
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-line text-[11px] tracking-[0.1em] text-muted uppercase">
                      <th className="px-5 py-2 font-semibold">Student</th>
                      <th className="px-3 py-2 text-right font-semibold">P / L / A / E</th>
                      <th className="px-5 py-2 text-right font-semibold">Attendance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.students.map((s) => (
                      <tr key={s.studentId} className="border-b border-line last:border-0">
                        <td className="px-5 py-2">{s.name}</td>
                        <td className="figures px-3 py-2 text-right text-muted">
                          {s.present} / {s.late} / {s.absent} / {s.excused}
                        </td>
                        <td className="figures px-5 py-2 text-right">{s.percent === null ? <span className="text-faint">No registers</span> : `${s.percent}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card className="flex flex-col">
              <h3 className="border-b border-line px-5 py-3 text-[13.5px] font-medium">Sessions</h3>
              {data.sessions.length === 0 ? (
                <p className="px-5 py-4 text-[13px] text-muted">The instructor has not scheduled any sessions.</p>
              ) : (
                <ul className="flex max-h-[460px] flex-col divide-y divide-line overflow-y-auto text-[13px]">
                  {data.sessions.map((s) => {
                    const b = registerBadge(s)
                    return (
                      <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                        <span className="flex min-w-[200px] flex-1 flex-col">
                          <Link to={`/admin/sessions/${s.id}?course=${encodeURIComponent(courseId)}`} className="font-medium underline decoration-transparent underline-offset-4 hover:decoration-amber">
                            {s.title}
                          </Link>
                          <span className="text-[12px] text-muted">
                            {dayHeading(s.startsAt)}, {timeRange(s)} · {SESSION_KIND_LABEL[s.kind]}
                          </span>
                        </span>
                        <Badge tone={b.tone}>{b.label}</Badge>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </section>
  )
}

/** Every student against every published quiz and assignment on this course (M10). Read only: teachers mark. */
function CourseResults({ courseId }: { courseId: string }) {
  const [data, setData] = useState<CourseResultsDTO | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    authApi.get<CourseResultsDTO>(`/api/admin/courses/${encodeURIComponent(courseId)}/results`).then((res) => {
      if (cancelled) return
      if (res.ok) setData(res.data)
      else setError(res.error)
    })
    return () => {
      cancelled = true
    }
  }, [courseId])

  return (
    <section className="flex flex-col gap-5 border-t border-line pt-8" aria-labelledby="results-heading">
      <div className="flex flex-col gap-1">
        <h2 id="results-heading" className="font-display text-[26px] leading-tight">
          Results
        </h2>
        <p className="text-[13.5px] text-muted">Read only. Teachers mark and release results from the teaching studio.</p>
      </div>
      {error && (
        <p role="alert" className="text-[14px] text-danger">
          {error}
        </p>
      )}
      {!data && !error && <Skeleton className="h-60" />}
      {data && <ResultsTable results={data} csvHref={`/api/admin/courses/${encodeURIComponent(courseId)}/results.csv`} />}
    </section>
  )
}
