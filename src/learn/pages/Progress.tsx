import { RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '../../components/Button'
import { Select } from '../../components/Field'
import { ProgressCharts } from '../../components/ProgressCharts'
import { Badge, EmptyState, Skeleton } from '../../components/ui'
import type { StudentProgressDTO } from '../../contracts/attendance'
import { ATTENDANCE_META, dayHeading, timeOf } from '../../lib/attendance-meta'
import { studentApi } from '../../lib/student-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { AnimatedHeading } from '../../components/effects'

/*
  /learn/progress: the student's own attendance and performance, month by
  month, across all courses or one. Only their own records, only published
  marks and released quiz results.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: StudentProgressDTO } | { status: 'error'; error: string }

export function StudentProgress() {
  useDocumentTitle('Progress · Student portal')
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [courseId, setCourseId] = useState('')

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    studentApi.get<StudentProgressDTO>('/api/student/progress').then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  const data = state.status === 'ready' ? state.data : null
  const course = data?.courses.find((c) => c.courseId === courseId)

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-5 border-b border-line pb-6 md:flex-row md:items-end md:justify-between">
        <div className="flex max-w-[62ch] flex-col gap-2">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-amber-ink uppercase">Progress</p>
          <h1 className="font-display text-[32px] leading-[1.05] tracking-[-0.015em] md:text-[40px]"><AnimatedHeading text="How you are doing" /></h1>
          <p className="text-[14.5px] leading-relaxed text-muted">Your attendance, marks, quiz results and completed lectures, month by month. Late counts as attended; excused absences are left out.</p>
        </div>
        {data && data.courses.length > 1 && (
          <Select label="Show" className="w-72" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">All my courses</option>
            {data.courses.map((c) => (
              <option key={c.courseId} value={c.courseId}>
                {c.title}
              </option>
            ))}
          </Select>
        )}
      </div>

      {state.status === 'loading' && <Skeleton className="h-80" />}
      {state.status === 'error' && (
        <div role="alert" className="flex flex-col items-start gap-3 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          {state.error}
          <Button size="sm" variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {data && data.courses.length === 0 && <EmptyState title="No courses yet" body="Your progress appears here once you are enrolled on a published course." />}

      {data && data.courses.length > 0 && <ProgressCharts performance={course ? course.performance : data.overall} />}

      {data &&
        (course ? [course] : data.courses).map((c) => (
          <section key={c.courseId} className="flex flex-col gap-3">
            <h2 className="font-display text-[22px]">{c.title}: attendance</h2>
            {c.recent.length === 0 ? (
              <p className="text-[13.5px] text-muted">No registers taken on this course yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line border border-line bg-surface">
                {c.recent.map((r) => (
                  <li key={r.sessionId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
                    <span className="w-52 shrink-0 text-[13px] text-muted">
                      {dayHeading(r.startsAt)}, {timeOf(r.startsAt)}
                    </span>
                    <span className="flex-1 font-medium">{r.title}</span>
                    {r.note && <span className="text-[12.5px] text-muted">{r.note}</span>}
                    <Badge tone={ATTENDANCE_META[r.status].tone}>{ATTENDANCE_META[r.status].label}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
    </div>
  )
}
