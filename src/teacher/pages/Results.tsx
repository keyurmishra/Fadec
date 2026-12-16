import { AlertCircle, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

import { Button } from '../../components/Button'
import { Select } from '../../components/Field'
import { ResultsTable } from '../../components/ResultsTable'
import { EmptyState, Skeleton } from '../../components/ui'
import type { CourseResultsDTO } from '../../contracts/quizzes'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader } from '../components/ui'

/*
  /teach/results: one course's results table (M10). Every enrolled student
  against every published quiz and assignment, read from D1 by the server,
  with a CSV download of the same figures.
*/
type Courses = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; courses: { id: string; title: string }[] }
type Table = { status: 'idle' } | { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; data: CourseResultsDTO }

export function TeacherResults() {
  useDocumentTitle('Results · Teaching studio')
  const [params, setParams] = useSearchParams()
  const [courses, setCourses] = useState<Courses>({ status: 'loading' })
  const [table, setTable] = useState<Table>({ status: 'idle' })
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    teacherApi.get<{ courses: { id: string; title: string }[] }>('/api/teacher/quizzes').then((res) => {
      if (live) setCourses(res.ok ? { status: 'ready', courses: res.data.courses } : { status: 'error', error: res.error })
    })
    return () => {
      live = false
    }
  }, [reload])

  const list = courses.status === 'ready' ? courses.courses : []
  const wanted = params.get('course')
  const courseId = wanted && list.some((c) => c.id === wanted) ? wanted : (list[0]?.id ?? '')

  useEffect(() => {
    if (!courseId) return
    let live = true
    setTable({ status: 'loading' })
    teacherApi.get<CourseResultsDTO>(`/api/teacher/courses/${encodeURIComponent(courseId)}/results`).then((res) => {
      if (live) setTable(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      live = false
    }
  }, [courseId, reload])

  const error = courses.status === 'error' ? courses.error : table.status === 'error' ? table.error : ''

  return (
    <section className="flex flex-col gap-7">
      <PageHeader
        eyebrow="Teaching studio"
        title="Results"
        description="Every student on a course against its published quizzes and assignments. Students see their own row on their Results page."
        actions={
          error ? (
            <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
          ) : undefined
        }
      />
      {error && (
        <div role="alert" className="flex items-center gap-2 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          <AlertCircle className="size-4" aria-hidden />
          {error}
        </div>
      )}
      {courses.status === 'loading' && <Skeleton className="h-72" />}
      {courses.status === 'ready' && list.length === 0 && <EmptyState title="No courses yet" body="The academy office assigns courses to you. Results appear here once you have one." />}
      {list.length > 0 && (
        <Select label="Course" value={courseId} onChange={(e) => setParams({ course: e.target.value }, { replace: true })} className="max-w-sm">
          {list.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </Select>
      )}
      {table.status === 'loading' && <Skeleton className="h-72" />}
      {table.status === 'ready' && <ResultsTable results={table.data} csvHref={`/api/teacher/courses/${encodeURIComponent(table.data.courseId)}/results.csv`} />}
    </section>
  )
}
