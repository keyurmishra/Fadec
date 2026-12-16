import { RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { Button } from '../../components/Button'
import { Select } from '../../components/Field'
import { ProgressCharts } from '../../components/ProgressCharts'
import { Badge, EmptyState, Skeleton } from '../../components/ui'
import type { PerformanceDTO, TeacherAttendanceDTO } from '../../contracts/attendance'
import { TEACHER_REGISTER_DAYS } from '../../contracts/attendance'
import { dateTime, dayHeading, timeRange } from '../../lib/attendance-meta'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader, Panel } from '../components/ui'

/*
  /teach/attendance: registers still to take, each student's attendance per
  course, and the course's attendance month by month. Every figure is counted
  by the server from saved registers.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: TeacherAttendanceDTO } | { status: 'error'; error: string }

export function TeacherAttendance() {
  useDocumentTitle('Attendance · Teaching studio')
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [courseId, setCourseId] = useState('')
  const [perf, setPerf] = useState<PerformanceDTO | null>(null)

  useEffect(() => {
    let cancelled = false
    teacherApi.get<TeacherAttendanceDTO>('/api/teacher/attendance').then((res) => {
      if (cancelled) return
      setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
      if (res.ok && res.data.courses.length) setCourseId((c) => c || res.data.courses[0].courseId)
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  useEffect(() => {
    if (!courseId) return
    let cancelled = false
    teacherApi.get<PerformanceDTO>(`/api/teacher/performance?courseId=${encodeURIComponent(courseId)}`).then((res) => {
      if (!cancelled && res.ok) setPerf(res.data)
    })
    return () => {
      cancelled = true
    }
  }, [courseId])

  const data = state.status === 'ready' ? state.data : null
  const course = data?.courses.find((c) => c.courseId === courseId)

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Teaching"
        title="Attendance"
        description={`Late counts as attended. Excused absences are left out. You can change a register for ${TEACHER_REGISTER_DAYS} days after the session, then the academy office corrects it.`}
      />

      {state.status === 'loading' && <Skeleton className="h-64" />}
      {state.status === 'error' && (
        <div role="alert" className="flex flex-col items-start gap-3 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          {state.error}
          <Button size="sm" variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}

      {data && (
        <Panel
          title="Registers to take"
          description={data.registersDue.length ? `${data.registersDue.length} session${data.registersDue.length === 1 ? '' : 's'} waiting` : 'You are up to date.'}
        >
          {data.registersDue.length === 0 ? (
            <p className="px-5 py-4 text-[13.5px] text-muted">No register is waiting. Sessions appear here once they start.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {data.registersDue.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="flex min-w-[220px] flex-1 flex-col">
                    <span className="font-medium">{s.title}</span>
                    <span className="text-[12.5px] text-muted">
                      {s.courseTitle} · {dayHeading(s.startsAt)}, {timeRange(s)} · open until {dateTime(s.teacherEditableUntil)}
                    </span>
                  </span>
                  <Button size="sm" to={`/teach/sessions/${s.id}`}>
                    Take register
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {data.registersMissed > 0 && (
            <p className="border-t border-line px-5 py-3 text-[12.5px] text-muted">
              {data.registersMissed} past session{data.registersMissed === 1 ? ' has' : 's have'} no register and {data.registersMissed === 1 ? 'is' : 'are'} past your{' '}
              {TEACHER_REGISTER_DAYS}-day window. {data.registersMissed === 1 ? 'It counts' : 'They count'} for nobody until the academy office fills {data.registersMissed === 1 ? 'it' : 'them'} in.
            </p>
          )}
        </Panel>
      )}

      {data && data.courses.length === 0 && <EmptyState title="No courses yet" body="The academy office assigns courses to you." />}

      {data && data.courses.length > 0 && (
        <>
          <div className="max-w-sm">
            <Select label="Course" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {data.courses.map((c) => (
                <option key={c.courseId} value={c.courseId}>
                  {c.title}
                </option>
              ))}
            </Select>
          </div>

          {perf && perf.scope.courseId === courseId && <ProgressCharts performance={perf} />}

          {course && (
            <Panel title="Students" description={`${course.sessionsHeld} session${course.sessionsHeld === 1 ? '' : 's'} with a register on this course`}>
              {course.students.length === 0 ? (
                <p className="px-5 py-4 text-[13.5px] text-muted">Nobody is enrolled on this course.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-line text-[11px] tracking-[0.12em] text-muted uppercase">
                        <th className="px-5 py-2 font-semibold">Student</th>
                        <th className="px-3 py-2 text-right font-semibold">Present</th>
                        <th className="px-3 py-2 text-right font-semibold">Late</th>
                        <th className="px-3 py-2 text-right font-semibold">Absent</th>
                        <th className="px-3 py-2 text-right font-semibold">Excused</th>
                        <th className="px-5 py-2 text-right font-semibold">Attendance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {course.students.map((s) => (
                        <tr key={s.studentId} className="border-b border-line last:border-0">
                          <td className="px-5 py-2.5">
                            <Link to={`/teach/analytics?course=${course.courseId}&student=${s.studentId}`} className="font-medium underline decoration-transparent underline-offset-4 hover:decoration-amber">
                              {s.name}
                            </Link>
                            <span className="figures block text-[12px] text-muted">{s.studentNo ?? 'No student number'}</span>
                          </td>
                          <td className="figures px-3 py-2.5 text-right">{s.present}</td>
                          <td className="figures px-3 py-2.5 text-right">{s.late}</td>
                          <td className="figures px-3 py-2.5 text-right">{s.absent}</td>
                          <td className="figures px-3 py-2.5 text-right">{s.excused}</td>
                          <td className="figures px-5 py-2.5 text-right">
                            {s.percent === null ? <span className="text-faint">No registers yet</span> : <Badge tone={s.percent >= 80 ? 'lime' : s.percent >= 60 ? 'amber' : 'danger'}>{s.percent}%</Badge>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}
        </>
      )}
    </section>
  )
}
