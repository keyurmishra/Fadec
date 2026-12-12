import { AlertCircle, RotateCw, Users } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'

import { Button } from '../../components/Button'
import { Input, Select } from '../../components/Field'
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui'
import type { TeacherRosterDTO } from '../../contracts/enrolment'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader } from '../components/ui'

/*
  /teach/students: who is enrolled on each of the teacher's courses, from D1.
  Handed-in work, lectures marked complete and attendance are counted by the
  server from stored records. A student with no counted register shows that
  instead of a number. Enrolment itself is managed by the office.
*/
type Load = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; data: TeacherRosterDTO }

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export function TeacherStudents() {
  useDocumentTitle('Students · Teaching studio')
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')

  useEffect(() => {
    let live = true
    setLoad({ status: 'loading' })
    teacherApi.get<TeacherRosterDTO>('/api/teacher/roster').then((res) => {
      if (live) setLoad(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      live = false
    }
  }, [reload])

  const courses = load.status === 'ready' ? load.data.courses : []
  const courseId = params.get('course') && courses.some((c) => c.courseId === params.get('course')) ? params.get('course')! : (courses[0]?.courseId ?? '')
  const course = courses.find((c) => c.courseId === courseId)
  const students = useMemo(() => {
    const term = q.trim().toLowerCase()
    return (course?.students ?? []).filter((s) => !term || `${s.name} ${s.studentNo ?? ''} ${s.cohort}`.toLowerCase().includes(term))
  }, [course, q])

  return (
    <section className="flex flex-col gap-7">
      <PageHeader
        eyebrow="Teaching studio"
        title="Students"
        description="Everyone enrolled on your courses. The academy office enrols and withdraws students; ask them if someone is missing."
        actions={
          load.status === 'error' && (
            <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
          )
        }
      />

      {load.status === 'loading' && <Skeleton className="h-72" />}
      {load.status === 'error' && (
        <div role="alert" className="flex items-center gap-2 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          <AlertCircle className="size-4" aria-hidden />
          {load.error}
        </div>
      )}
      {load.status === 'ready' && courses.length === 0 && (
        <EmptyState icon={<Users className="size-5" aria-hidden />} title="No courses yet" body="The academy office assigns courses to you. Your students appear here once you have one." />
      )}

      {course && (
        <Card className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-end gap-3">
            <Select
              label="Course"
              value={courseId}
              onChange={(e) => setParams({ course: e.target.value }, { replace: true })}
              className="min-w-72"
            >
              {courses.map((c) => (
                <option key={c.courseId} value={c.courseId}>
                  {c.title} ({c.students.length})
                </option>
              ))}
            </Select>
            <Input label="Filter" hideLabel placeholder="Filter by name, number or cohort" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-64 flex-1" />
          </div>
          <p className="text-[13px] text-muted">
            {course.status !== 'PUBLISHED' && (
              <>
                <Badge tone="amber">{course.status === 'ARCHIVED' ? 'Archived' : 'Not published'}</Badge>{' '}
              </>
            )}
            {course.assignmentsSet} published assignment{course.assignmentsSet === 1 ? '' : 's'} and {course.quizzesSet} published quiz{course.quizzesSet === 1 ? '' : 'zes'} and{' '}
            {course.lecturesPublished} published lecture{course.lecturesPublished === 1 ? '' : 's'} on this course. Students mark lectures complete themselves.
          </p>

          {course.students.length === 0 ? (
            <EmptyState icon={<Users className="size-5" aria-hidden />} title="Nobody enrolled yet" body="The academy office enrols students on this course." />
          ) : students.length === 0 ? (
            <p className="text-[13.5px] text-muted">No student matches “{q.trim()}”.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line text-[11px] tracking-[0.12em] text-muted uppercase">
                    <th className="py-2 pr-3 font-semibold">Student</th>
                    <th className="py-2 pr-3 font-semibold">Cohort</th>
                    <th className="py-2 pr-3 font-semibold">Enrolled</th>
                    <th className="py-2 pr-3 text-right font-semibold">Assignments handed in</th>
                    <th className="py-2 pr-3 text-right font-semibold">Quizzes taken</th>
                    <th className="py-2 pr-3 font-semibold">Attendance</th>
                    <th className="py-2 text-right font-semibold">Lectures completed</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => (
                    <tr key={s.studentId} className="border-b border-line">
                      <td className="py-2.5 pr-3">
                        <span className="block font-medium">{s.name}</span>
                        <span className="figures block text-[12px] text-muted">{s.studentNo ?? 'No student number'}</span>
                      </td>
                      <td className="py-2.5 pr-3">{s.cohort}</td>
                      <td className="py-2.5 pr-3 text-muted">{dateLabel(s.enrolledAt)}</td>
                      <td className="figures py-2.5 pr-3 text-right">
                        {s.assignmentsHandedIn} of {course.assignmentsSet}
                      </td>
                      <td className="figures py-2.5 pr-3 text-right">
                        {s.quizzesAttempted} of {course.quizzesSet}
                      </td>
                      <td className="figures py-2.5 pr-3">
                        {s.attendancePercent === null ? <span className="text-faint">No registers yet</span> : `${s.attendancePercent}%`}
                      </td>
                      <td className="figures py-2.5 text-right">
                        {s.lecturesCompleted} of {course.lecturesPublished}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </section>
  )
}
