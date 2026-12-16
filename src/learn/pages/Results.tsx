import { ArrowRight, RotateCw, Table2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { Button } from '../../components/Button'
import { ResultCell } from '../../components/ResultsTable'
import { Card, EmptyState, Skeleton } from '../../components/ui'
import type { StudentResultsDTO } from '../../contracts/quizzes'
import { studentApi } from '../../lib/student-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'

/*
  /learn/results (M10): every released quiz result and published assignment
  mark, course by course. Only the student's own records. A quiz shows the
  best released attempt; anything without a result says why.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: StudentResultsDTO } | { status: 'error'; error: string }

const avg = (value: number | null) => (value === null ? 'No results yet' : `${value}%`)

export function StudentResults() {
  useDocumentTitle('Results · Student portal')
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    studentApi.get<StudentResultsDTO>('/api/student/results').then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-5 border-b border-line pb-6 md:flex-row md:items-end md:justify-between">
        <div className="flex max-w-[62ch] flex-col gap-2">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-amber-ink uppercase">Results</p>
          <h1 className="font-display text-[32px] leading-[1.05] tracking-[-0.015em] md:text-[40px]">Your results</h1>
          <p className="text-[14.5px] leading-relaxed text-muted">
            Quiz results once your teacher releases them, and assignment marks once they are returned. For a quiz you took more than once, your best result counts.
          </p>
        </div>
        {state.status === 'error' && (
          <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        )}
      </div>

      {state.status === 'loading' && <Skeleton className="h-72" />}
      {state.status === 'error' && (
        <div role="alert" className="border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          {state.error}
        </div>
      )}
      {state.status === 'ready' && state.data.courses.length === 0 && (
        <EmptyState icon={<Table2 className="size-5" aria-hidden />} title="No courses yet" body="Your results appear here once you are enrolled on a course." />
      )}

      {state.status === 'ready' &&
        state.data.courses.map((course) => (
          <section key={course.courseId} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[17px] font-semibold tracking-[-0.005em]">{course.courseTitle}</h2>
              <p className="figures text-[12.5px] text-muted">
                Quizzes: {avg(course.quizAverage)} · Assignments: {avg(course.assignmentAverage)}
              </p>
            </div>
            {course.items.length === 0 ? (
              <p className="text-[13.5px] text-muted">Nothing has been set on this course yet.</p>
            ) : (
              <Card as="section" className="overflow-hidden">
                <ul className="flex flex-col divide-y divide-line">
                  {course.items.map((item) => (
                    <li key={item.id}>
                      <Link to={item.href} className="group flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-surface-2">
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-[10.5px] font-semibold tracking-[0.12em] text-muted uppercase">
                            {item.kind === 'QUIZ' ? 'Quiz' : 'Assignment'}
                            {item.subjectName ? ` · ${item.subjectName}` : ''}
                          </span>
                          <span className="truncate text-[14.5px] font-medium">{item.title}</span>
                        </span>
                        <ResultCell cell={item.cell} />
                        <ArrowRight className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </section>
        ))}
      {state.status === 'ready' && state.data.courses.length > 0 && (
        <p className="text-[12px] text-muted">
          Averages are plain means of the results shown, not a course grade. Month-by-month figures are on your <Link to="/learn/progress" className="underline underline-offset-4">Progress</Link> page.
        </p>
      )}
    </div>
  )
}
