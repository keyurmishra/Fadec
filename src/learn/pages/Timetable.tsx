import { ExternalLink, MapPin, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '../../components/Button'
import { Badge, EmptyState, Skeleton } from '../../components/ui'
import type { StudentTimetableDTO } from '../../contracts/attendance'
import { ATTENDANCE_META, SESSION_KIND_LABEL, byDay, dayHeading, timeRange } from '../../lib/attendance-meta'
import { studentApi } from '../../lib/student-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { AnimatedHeading } from '../../components/effects'

/*
  /learn/timetable: the student's classes for the last week and the next six,
  across their courses. Cancelled classes stay listed and say so. A past class
  shows the student's own mark once the register is taken.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: StudentTimetableDTO } | { status: 'error'; error: string }

export function StudentTimetable() {
  useDocumentTitle('Timetable · Student portal')
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    studentApi.get<StudentTimetableDTO>('/api/student/timetable').then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  const now = Date.now()
  return (
    <div className="flex flex-col gap-8">
      <div className="flex max-w-[62ch] flex-col gap-2 border-b border-line pb-6">
        <p className="text-[11px] font-semibold tracking-[0.16em] text-amber-ink uppercase">Timetable</p>
        <h1 className="font-display text-[32px] leading-[1.05] tracking-[-0.015em] md:text-[40px]"><AnimatedHeading text="Your classes" /></h1>
        <p className="text-[14.5px] leading-relaxed text-muted">The last week and the next six, across your courses. Times are in your device's time zone.</p>
      </div>

      {state.status === 'loading' && <Skeleton className="h-64" />}
      {state.status === 'error' && (
        <div role="alert" className="flex flex-col items-start gap-3 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          {state.error}
          <Button size="sm" variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {state.status === 'ready' && state.data.items.length === 0 && (
        <EmptyState title="No classes scheduled" body="Your instructors have not scheduled classes in these weeks. They appear here as soon as they do." />
      )}
      {state.status === 'ready' &&
        byDay(state.data.items).map((g) => (
          <section key={g.day} className="flex flex-col gap-2">
            <h2 className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">{dayHeading(g.items[0].startsAt)}</h2>
            <ul className="flex flex-col divide-y divide-line border border-line bg-surface">
              {g.items.map((s) => {
                const cancelled = s.status === 'CANCELLED'
                const past = Date.parse(s.endsAt) < now
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                    <span className="figures w-28 shrink-0 text-[13.5px] text-muted">{timeRange(s)}</span>
                    <span className="flex min-w-[220px] flex-1 flex-col gap-0.5">
                      <span className={`font-medium ${cancelled ? 'text-muted line-through' : ''}`}>{s.title}</span>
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
                        {s.meetingUrl && !cancelled && (
                          <a href={s.meetingUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-fg underline underline-offset-4">
                            Join online
                            <ExternalLink className="size-3" aria-hidden />
                          </a>
                        )}
                        {cancelled && s.cancelNote && <span>{s.cancelNote}</span>}
                      </span>
                    </span>
                    {cancelled ? (
                      <Badge tone="danger">Cancelled</Badge>
                    ) : s.myStatus ? (
                      <Badge tone={ATTENDANCE_META[s.myStatus].tone}>{ATTENDANCE_META[s.myStatus].label}</Badge>
                    ) : past ? (
                      <span className="text-[12px] text-faint">Register not taken yet</span>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
    </div>
  )
}
