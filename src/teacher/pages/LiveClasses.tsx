import { AlertCircle, CalendarPlus, ChevronLeft, ChevronRight, ExternalLink, MapPin, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { Button } from '../../components/Button'
import { Input, Select } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/Toast'
import { Badge, EmptyState, Skeleton } from '../../components/ui'
import { SESSION_KINDS, type ClassSessionDTO, type SessionCreatedDTO, type SessionKind, type TeacherSessionsDTO } from '../../contracts/attendance'
import { SESSION_KIND_LABEL, byDay, dayHeading, registerBadge, timeRange } from '../../lib/attendance-meta'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader } from '../components/ui'

/*
  /teach/live: the teacher's class schedule. Four weeks at a time, starting
  yesterday, so a session that just ended is still here for its register.
  Sessions are scheduled on the teacher's own courses; a weekly series becomes
  separate sessions that can each be moved or cancelled. Clashes are a
  warning from the server, not a refusal.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: TeacherSessionsDTO } | { status: 'error'; error: string }

const DAY = 864e5
const WINDOW = 28 * DAY

export function TeacherLiveClasses() {
  useDocumentTitle('Live classes · Teaching studio')
  const toast = useToast()
  const [offset, setOffset] = useState(0)
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [creating, setCreating] = useState(false)
  const [cancelling, setCancelling] = useState<ClassSessionDTO | null>(null)
  const [clashes, setClashes] = useState<SessionCreatedDTO['clashes']>([])

  useEffect(() => {
    let cancelled = false
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const from = start.getTime() - DAY + offset * WINDOW
    setState((s) => (s.status === 'ready' ? s : { status: 'loading' }))
    teacherApi
      .get<TeacherSessionsDTO>(`/api/teacher/sessions?from=${encodeURIComponent(new Date(from).toISOString())}&to=${encodeURIComponent(new Date(from + WINDOW).toISOString())}`)
      .then((res) => {
        if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
      })
    return () => {
      cancelled = true
    }
  }, [offset, reload])

  const data = state.status === 'ready' ? state.data : null
  const openCourses = data?.courses.filter((c) => !c.archived) ?? []

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Teaching"
        title="Live classes"
        description="Your class schedule. Take the register from the moment a session starts, for up to 7 days after it ends."
        actions={
          <Button icon={<CalendarPlus className="size-4" aria-hidden />} disabled={!openCourses.length} onClick={() => setCreating(true)}>
            Schedule a class
          </Button>
        }
      />

      {clashes.length > 0 && (
        <div role="status" className="flex items-start gap-2.5 border border-[rgb(176_118_28/0.35)] bg-amber-soft px-4 py-3 text-[13.5px]">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-ink" aria-hidden />
          <span className="flex-1">
            Saved, but it overlaps {clashes.length === 1 ? 'another of your sessions' : `${clashes.length} of your sessions`}:{' '}
            {clashes
              .slice(0, 3)
              .map((c) => `${c.title} (${c.courseTitle}, ${new Date(c.startsAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})`)
              .join('; ')}
            {clashes.length > 3 ? '…' : '.'}
          </span>
          <button type="button" className="text-[12px] underline underline-offset-4" onClick={() => setClashes([])}>
            Dismiss
          </button>
        </div>
      )}

      {data && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13.5px] text-muted">
            {new Date(data.from).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} to{' '}
            {new Date(Date.parse(data.to) - 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={<ChevronLeft className="size-4" aria-hidden />} onClick={() => setOffset((o) => o - 1)}>
              Earlier
            </Button>
            {offset !== 0 && (
              <Button size="sm" variant="ghost" onClick={() => setOffset(0)}>
                Now
              </Button>
            )}
            <Button size="sm" variant="secondary" iconRight={<ChevronRight className="size-4" aria-hidden />} onClick={() => setOffset((o) => o + 1)}>
              Later
            </Button>
          </div>
        </div>
      )}

      {state.status === 'loading' && (
        <div className="flex flex-col gap-3" role="status" aria-label="Loading schedule">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      )}
      {state.status === 'error' && (
        <div role="alert" className="flex flex-col items-start gap-3 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          {state.error}
          <Button size="sm" variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}

      {data && data.items.length === 0 && (
        <EmptyState
          title="No classes in these four weeks"
          body={openCourses.length ? 'Schedule a session on one of your courses. A weekly class can be created as a series.' : 'You have no open courses to schedule on.'}
        />
      )}

      {data &&
        byDay(data.items).map((group) => (
          <div key={group.day} className="flex flex-col gap-2">
            <h2 className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">{dayHeading(group.items[0].startsAt)}</h2>
            <ul className="flex flex-col divide-y divide-line border border-line bg-surface">
              {group.items.map((s) => {
                const badge = registerBadge(s)
                const cancelled = s.status === 'CANCELLED'
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                    <span className="figures w-28 shrink-0 text-[13.5px] text-muted">{timeRange(s)}</span>
                    <span className="flex min-w-[220px] flex-1 flex-col gap-0.5">
                      <Link
                        to={`/teach/sessions/${s.id}`}
                        className={`font-medium underline decoration-transparent underline-offset-4 hover:decoration-amber ${cancelled ? 'text-muted line-through' : ''}`}
                      >
                        {s.title}
                      </Link>
                      <span className="flex flex-wrap items-center gap-x-3 text-[12.5px] text-muted">
                        <span>
                          {s.courseTitle} · {SESSION_KIND_LABEL[s.kind]}
                        </span>
                        {s.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="size-3" aria-hidden />
                            {s.location}
                          </span>
                        )}
                        {s.meetingUrl && (
                          <a href={s.meetingUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 underline underline-offset-4">
                            Meeting link
                            <ExternalLink className="size-3" aria-hidden />
                          </a>
                        )}
                        {cancelled && s.cancelNote && <span>Cancelled: {s.cancelNote}</span>}
                      </span>
                    </span>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                    <span className="flex gap-2">
                      {(s.registerState === 'DUE' || s.registerState === 'TAKEN') && (
                        <Button size="sm" variant={s.registerState === 'DUE' ? 'primary' : 'secondary'} to={`/teach/sessions/${s.id}`}>
                          {s.registerState === 'DUE' ? 'Take register' : 'View register'}
                        </Button>
                      )}
                      {s.registerState === 'NOT_STARTED' && (
                        <Button size="sm" variant="ghost" onClick={() => setCancelling(s)}>
                          Cancel
                        </Button>
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}

      {creating && data && (
        <ScheduleModal
          courses={openCourses}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false)
            setClashes(created.clashes)
            toast(created.sessions.length === 1 ? 'Class scheduled' : `${created.sessions.length} classes scheduled`)
            setReload((n) => n + 1)
          }}
        />
      )}
      {cancelling && (
        <CancelModal
          session={cancelling}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null)
            toast('Class cancelled')
            setReload((n) => n + 1)
          }}
        />
      )}
    </section>
  )
}

const toLocalInput = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function ScheduleModal({ courses, onClose, onCreated }: { courses: Array<{ id: string; title: string }>; onClose: () => void; onCreated: (c: SessionCreatedDTO) => void }) {
  const tomorrow = new Date(Date.now() + DAY)
  tomorrow.setHours(9, 0, 0, 0)
  const [courseId, setCourseId] = useState(courses[0]?.id ?? '')
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<SessionKind>('GROUND_SCHOOL')
  const [startsAt, setStartsAt] = useState(toLocalInput(tomorrow))
  const [duration, setDuration] = useState('60')
  const [location, setLocation] = useState('')
  const [meetingUrl, setMeetingUrl] = useState('')
  const [repeat, setRepeat] = useState('1')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true)
    setErrors({})
    setFormError('')
    const res = await teacherApi.post<SessionCreatedDTO>('/api/teacher/sessions', {
      courseId,
      title,
      kind,
      startsAt: startsAt ? new Date(startsAt).toISOString() : '',
      durationMinutes: Number(duration),
      location,
      meetingUrl: meetingUrl.trim() || null,
      repeatWeeks: Number(repeat),
    })
    setBusy(false)
    if (!res.ok) {
      setErrors(res.fieldErrors ?? {})
      if (!res.fieldErrors) setFormError(res.error)
      return
    }
    onCreated(res.data)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Schedule a class"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button loading={busy} onClick={submit}>
            {Number(repeat) > 1 ? `Schedule ${repeat} classes` : 'Schedule class'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Select label="Course" value={courseId} onChange={(e) => setCourseId(e.target.value)} error={errors.courseId}>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </Select>
        <Input label="Title" value={title} onChange={(e) => setTitle(e.target.value)} error={errors.title} placeholder="Meteorology: fronts and air masses" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Type" value={kind} onChange={(e) => setKind(e.target.value as SessionKind)} error={errors.kind}>
            {SESSION_KINDS.map((k) => (
              <option key={k} value={k}>
                {SESSION_KIND_LABEL[k]}
              </option>
            ))}
          </Select>
          <Input label="Length (minutes)" inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} error={errors.durationMinutes} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Starts" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} error={errors.startsAt} />
          <Select label="Repeat weekly" value={repeat} onChange={(e) => setRepeat(e.target.value)} error={errors.repeatWeeks}>
            {[1, 2, 4, 6, 8, 10, 12, 16, 20, 26].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? 'Does not repeat' : `For ${n} weeks`}
              </option>
            ))}
          </Select>
        </div>
        <Input label="Place" optional value={location} onChange={(e) => setLocation(e.target.value)} error={errors.location} placeholder="Briefing room 2" />
        <Input
          label="Meeting link"
          optional
          type="url"
          value={meetingUrl}
          onChange={(e) => setMeetingUrl(e.target.value)}
          error={errors.meetingUrl}
          hint="For an online class: a https link from the service the academy uses. Students open it in a new tab."
        />
        {formError && (
          <p role="alert" className="text-[13px] text-danger">
            {formError}
          </p>
        )}
      </div>
    </Modal>
  )
}

function CancelModal({ session, onClose, onDone }: { session: ClassSessionDTO; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit() {
    setBusy(true)
    const res = await teacherApi.post(`/api/teacher/sessions/${session.id}/cancel`, { note })
    setBusy(false)
    if (!res.ok) return setError(res.fieldErrors?.note ?? res.error)
    onDone()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Cancel this class?"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="danger" loading={busy} onClick={submit}>
            Cancel class
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[14px] text-muted">
          {session.title}, {dayHeading(session.startsAt)} {timeRange(session)}. It stays on the schedule marked as cancelled, and students see that on their timetable.
        </p>
        <Input label="Note for students" optional value={note} onChange={(e) => setNote(e.target.value)} error={error || undefined} placeholder="Aircraft unavailable" />
      </div>
    </Modal>
  )
}
