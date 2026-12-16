import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

import { Select } from '../../components/Field'
import { ProgressCharts } from '../../components/ProgressCharts'
import { Skeleton } from '../../components/ui'
import type { PerformanceDTO } from '../../contracts/attendance'
import type { TeacherRosterDTO } from '../../contracts/enrolment'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader } from '../components/ui'

/*
  /teach/analytics: performance month by month, for all of the teacher's
  courses, one course, or one student on it. Attendance, published assignment
  marks, released quiz scores and lectures completed, all counted by the server.
*/
export function TeacherAnalytics() {
  useDocumentTitle('Analytics & reports · Teaching studio')
  const [params, setParams] = useSearchParams()
  const courseId = params.get('course') ?? ''
  const studentId = params.get('student') ?? ''
  const [roster, setRoster] = useState<TeacherRosterDTO | null>(null)
  const [perf, setPerf] = useState<PerformanceDTO | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    teacherApi.get<TeacherRosterDTO>('/api/teacher/roster').then((res) => res.ok && setRoster(res.data))
  }, [])

  useEffect(() => {
    let cancelled = false
    const q = new URLSearchParams()
    if (courseId) q.set('courseId', courseId)
    if (courseId && studentId) q.set('studentId', studentId)
    setError('')
    teacherApi.get<PerformanceDTO>(`/api/teacher/performance?${q}`).then((res) => {
      if (cancelled) return
      if (res.ok) setPerf(res.data)
      else setError(res.error)
    })
    return () => {
      cancelled = true
    }
  }, [courseId, studentId])

  const course = roster?.courses.find((c) => c.courseId === courseId)
  const choose = (next: { course?: string; student?: string }) => {
    const p = new URLSearchParams()
    const c = next.course ?? courseId
    if (c) p.set('course', c)
    if (c && next.student) p.set('student', next.student)
    setParams(p, { replace: true })
  }

  const heading = perf?.scope.studentName ? `${perf.scope.studentName}, ${perf.scope.courseTitle}` : (perf?.scope.courseTitle ?? 'All your courses')

  return (
    <section className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Teaching"
        title="Analytics & reports"
        description="Attendance, published assignment marks, released quiz scores and lectures completed, month by month. Nothing here is estimated: a month with no records is left empty."
      />
      <div className="flex flex-wrap gap-4">
        <Select label="Course" className="w-72" value={courseId} onChange={(e) => choose({ course: e.target.value, student: '' })}>
          <option value="">All your courses</option>
          {roster?.courses.map((c) => (
            <option key={c.courseId} value={c.courseId}>
              {c.title}
            </option>
          ))}
        </Select>
        <Select label="Student" className="w-72" value={studentId} disabled={!course} onChange={(e) => choose({ student: e.target.value })}>
          <option value="">Whole class</option>
          {course?.students.map((s) => (
            <option key={s.studentId} value={s.studentId}>
              {s.name}
            </option>
          ))}
        </Select>
      </div>
      {error && (
        <p role="alert" className="text-[14px] text-danger">
          {error}
        </p>
      )}
      {!perf && !error && <Skeleton className="h-80" />}
      {perf && (
        <div className="flex flex-col gap-3">
          <h2 className="font-display text-[22px]">{heading}</h2>
          <ProgressCharts performance={perf} />
        </div>
      )}
    </section>
  )
}
