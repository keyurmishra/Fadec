import { ArrowLeft, Check, Circle, Clock, Lock, PlayCircle, FileText, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { Button } from '../../components/Button'
import { Badge, EmptyState, Skeleton } from '../../components/ui'
import type { StudentCourseOutlineDTO, StudentOutlineLectureDTO } from '../../contracts/lectures'
import { studentApi } from '../../lib/student-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { dateTimeLabel } from '../meta'
import { LectureProgress } from '../components/LectureProgress'
import { ReaderCard } from '../../components/Announcements'
import type { ReaderAnnouncementDTO, StudentAnnouncementsDTO } from '../../contracts/announcements'
import { useUnread } from '../components/StudentShell'

/*
  /learn/courses/:courseId: the course outline as the student sees it. Only
  published lectures arrive from the server. One outside its window is listed
  with its date but has no link, because its contents are not sent until it
  opens. Completion ticks and the progress count come from the server.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: StudentCourseOutlineDTO } | { status: 'error'; error: string; code: number }

export function StudentCourseOutline() {
  const { courseId = '' } = useParams()
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)

  useDocumentTitle(`${state.status === 'ready' ? state.data.title : 'Course'} · Student portal`)

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    studentApi.get<StudentCourseOutlineDTO>(`/api/student/courses/${encodeURIComponent(courseId)}`).then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error, code: res.status })
    })
    return () => {
      cancelled = true
    }
  }, [courseId, reload])

  return (
    <div className="flex flex-col gap-8">
      <Link
        to="/learn/courses"
        className="inline-flex min-h-9 w-fit items-center gap-2 text-[13px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg"
      >
        <ArrowLeft className="size-4" aria-hidden />
        My courses
      </Link>

      {state.status === 'loading' && (
        <div className="flex flex-col gap-4" role="status" aria-label="Loading course">
          <Skeleton className="h-10 w-80" />
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-64" />
        </div>
      )}

      {state.status === 'error' && state.code === 404 && (
        <EmptyState
          title="That course could not be found"
          body="It may not be published yet, you may no longer be enrolled on it, or the link may be old."
          action={
            <Button to="/learn/courses" variant="secondary">
              Back to my courses
            </Button>
          }
        />
      )}

      {state.status === 'error' && state.code !== 404 && (
        <div role="alert" className="flex flex-col items-start gap-3 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          <span>{state.error}</span>
          <Button variant="secondary" size="sm" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}

      {state.status === 'ready' && <Outline course={state.data} />}
    </div>
  )
}

function Outline({ course }: { course: StudentCourseOutlineDTO }) {
  const lectures = course.modules.flatMap((m) => m.chapters.flatMap((c) => c.lectures))
  const nextUp = lectures.find((l) => l.availability === 'OPEN' && !l.completed)

  return (
    <>
      <header className="flex flex-col gap-5 border-b border-line pb-6 md:flex-row md:items-end md:justify-between">
        <div className="flex max-w-[64ch] flex-col gap-2">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-amber-ink uppercase">Course · With {course.instructorName}</p>
          <h1 className="font-display text-[32px] leading-[1.05] tracking-[-0.015em] md:text-[40px]">{course.title}</h1>
          <p className="text-[14.5px] leading-relaxed text-muted">{course.summary}</p>
        </div>
        <div className="flex w-full max-w-[280px] flex-col gap-3">
          <LectureProgress progress={course.progress} />
          {nextUp && (
            <Button to={`/learn/lectures/${nextUp.id}`} icon={<PlayCircle className="size-4" aria-hidden />}>
              {lectures.some((l) => l.completed) ? 'Continue' : 'Start'}: {nextUp.title}
            </Button>
          )}
        </div>
      </header>

      <CourseAnnouncements courseId={course.courseId} />

      {lectures.length === 0 ? (
        <EmptyState
          icon={<FileText className="size-5" aria-hidden />}
          title="No lectures published yet"
          body="Your instructor has not published any lectures on this course. They appear here as soon as they do."
        />
      ) : (
        <ol className="flex flex-col gap-8">
          {course.modules.map((m, mi) => (
            <li key={m.id} className="flex flex-col gap-4">
              <h2 className="font-display text-[22px] leading-snug">
                <span className="figures mr-2 text-muted">{mi + 1}.</span>
                {m.title}
              </h2>
              {m.chapters.map((ch) => (
                <section key={ch.id} aria-label={ch.title} className="border border-line bg-surface">
                  <h3 className="border-b border-line px-5 py-3 text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">{ch.title}</h3>
                  <ul className="flex flex-col divide-y divide-line">
                    {ch.lectures.map((l) => (
                      <LectureRow key={l.id} lecture={l} />
                    ))}
                  </ul>
                </section>
              ))}
            </li>
          ))}
        </ol>
      )}
    </>
  )
}

function LectureRow({ lecture: l }: { lecture: StudentOutlineLectureDTO }) {
  const open = l.availability === 'OPEN'
  const icon = l.completed ? (
    <span className="flex size-6 items-center justify-center rounded-full bg-navy text-surface">
      <Check className="size-3.5" aria-hidden />
    </span>
  ) : open ? (
    <Circle className="size-6 text-line-strong" aria-hidden />
  ) : (
    <Lock className="size-5 text-faint" aria-hidden />
  )

  return (
    <li className="flex items-center gap-4 px-5 py-3.5">
      <span className="flex size-6 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {open ? (
          <Link to={`/learn/lectures/${l.id}`} className="text-[14.5px] font-medium underline decoration-transparent underline-offset-4 hover:decoration-amber">
            {l.title}
          </Link>
        ) : (
          <span className="text-[14.5px] font-medium text-muted">{l.title}</span>
        )}
        <span className="flex flex-wrap items-center gap-x-3 text-[12px] text-muted">
          <span className="inline-flex items-center gap-1">
            {l.kind === 'VIDEO' ? <PlayCircle className="size-3.5" aria-hidden /> : <FileText className="size-3.5" aria-hidden />}
            {l.kind === 'VIDEO' ? 'Video' : 'Reading'}
          </span>
          <span className="figures inline-flex items-center gap-1">
            <Clock className="size-3.5" aria-hidden />
            {l.estimatedMinutes} min
          </span>
          {open && l.availableUntil && <span>Open until {dateTimeLabel(l.availableUntil)}</span>}
        </span>
      </span>
      <span className="shrink-0">
        {l.completed && <span className="sr-only">Completed</span>}
        {l.availability === 'NOT_YET_OPEN' && <Badge tone="amber">Opens {l.availableFrom ? dateTimeLabel(l.availableFrom) : 'soon'}</Badge>}
        {l.availability === 'CLOSED' && <Badge tone="neutral">Closed {l.availableUntil ? dateTimeLabel(l.availableUntil) : ''}</Badge>}
      </span>
    </li>
  )
}

/** The course's latest announcements (pinned first). Nothing is shown when there are none. */
function CourseAnnouncements({ courseId }: { courseId: string }) {
  const [items, setItems] = useState<ReaderAnnouncementDTO[]>([])
  const { refresh } = useUnread()
  useEffect(() => {
    let cancelled = false
    studentApi.get<StudentAnnouncementsDTO>(`/api/student/announcements?courseId=${encodeURIComponent(courseId)}`).then((res) => {
      if (!cancelled && res.ok) setItems(res.data.items.slice(0, 3))
    })
    return () => {
      cancelled = true
    }
  }, [courseId])
  if (!items.length) return null
  async function open(id: string) {
    const res = await studentApi.post<ReaderAnnouncementDTO>(`/api/student/announcements/${id}/read`, {})
    if (res.ok) {
      setItems((list) => list.map((a) => (a.id === id ? res.data : a)))
      refresh()
    }
  }
  return (
    <section aria-label="Course announcements" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[22px]">Announcements</h2>
        <Link to="/learn/announcements" className="text-[12.5px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
          All announcements
        </Link>
      </div>
      {items.map((a) => (
        <ReaderCard key={a.id} item={a} onOpen={open} />
      ))}
    </section>
  )
}
