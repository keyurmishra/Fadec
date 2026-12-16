import { BookOpen, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { Button } from '../../components/Button'
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui'
import type { StudentCoursesDTO } from '../../contracts/enrolment'
import { studentApi } from '../../lib/student-api'
import { LectureProgress } from '../components/LectureProgress'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { AnimatedHeading } from '../../components/effects'

/*
  /learn/courses: the published courses the student is enrolled on, with what
  is open on each and how many lectures the student has completed. Courses
  still being prepared are counted, not named.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: StudentCoursesDTO } | { status: 'error'; error: string }

const LEVEL: Record<string, string> = { INTRODUCTORY: 'Introductory', INTERMEDIATE: 'Intermediate', ADVANCED: 'Advanced' }

export function StudentCourses() {
  useDocumentTitle('My courses · Student portal')
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    studentApi.get<StudentCoursesDTO>('/api/student/courses').then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  const data = state.status === 'ready' ? state.data : null

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-5 border-b border-line pb-6 md:flex-row md:items-end md:justify-between">
        <div className="flex max-w-[62ch] flex-col gap-2">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-amber-ink uppercase">My courses</p>
          <h1 className="font-display text-[32px] leading-[1.05] tracking-[-0.015em] md:text-[40px]"><AnimatedHeading text="Your courses" /></h1>
          <p className="text-[14.5px] leading-relaxed text-muted">The courses the academy has enrolled you on, and what is open on each right now.</p>
        </div>
        {state.status === 'error' && (
          <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        )}
      </div>

      {state.status === 'loading' && (
        <div className="grid gap-4 md:grid-cols-2" role="status" aria-label="Loading courses">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      )}
      {state.status === 'error' && (
        <div role="alert" className="border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          {state.error}
        </div>
      )}

      {data && data.items.length === 0 && (
        <EmptyState
          icon={<BookOpen className="size-5" aria-hidden />}
          title={data.preparingCount ? 'Your courses are being prepared' : 'No courses yet'}
          body={
            data.preparingCount
              ? `You are enrolled on ${data.preparingCount === 1 ? 'a course' : `${data.preparingCount} courses`} that ${data.preparingCount === 1 ? 'its instructor has' : 'their instructors have'} not published yet. ${data.preparingCount === 1 ? 'It appears here once it is' : 'They appear here once they are'}.`
              : 'The academy office enrols you on your courses. If you expected one here, contact them.'
          }
        />
      )}

      {data && data.items.length > 0 && (
        <>
          <ul className="grid gap-4 md:grid-cols-2">
            {data.items.map((c) => (
              <li key={c.courseId}>
                <Card className="flex h-full flex-col gap-3 p-5">
                  <p className="text-[11px] font-semibold tracking-[0.14em] text-muted uppercase">
                    {c.category} · {LEVEL[c.level] ?? c.level}
                  </p>
                  <h2 className="font-display text-[22px] leading-snug">
                    <Link to={`/learn/courses/${c.courseId}`} className="underline decoration-transparent underline-offset-4 hover:decoration-amber">
                      {c.title}
                    </Link>
                  </h2>
                  <p className="text-[14px] leading-relaxed text-muted">{c.summary}</p>
                  <p className="text-[13px] text-muted">With {c.instructorName}</p>
                  <LectureProgress progress={c.lectures} compact />
                  <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3 text-[13px]">
                    <Link to="/learn/assignments" className="underline-offset-2 hover:underline">
                      <Badge tone={c.openAssignments ? 'amber' : 'neutral'}>
                        {c.openAssignments} open assignment{c.openAssignments === 1 ? '' : 's'}
                      </Badge>
                    </Link>
                    <Link to="/learn/quizzes" className="underline-offset-2 hover:underline">
                      <Badge tone={c.openQuizzes ? 'amber' : 'neutral'}>
                        {c.openQuizzes} open quiz{c.openQuizzes === 1 ? '' : 'zes'}
                      </Badge>
                    </Link>
                    <Link
                      to={`/learn/courses/${c.courseId}`}
                      className="ml-auto text-[13px] font-medium underline decoration-line-strong underline-offset-4 hover:decoration-amber"
                    >
                      Open course
                    </Link>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {data.preparingCount > 0 && (
            <p className="text-[13px] text-muted">
              You are also enrolled on {data.preparingCount === 1 ? 'one more course' : `${data.preparingCount} more courses`} still being prepared.{' '}
              {data.preparingCount === 1 ? 'It appears' : 'They appear'} here once published.
            </p>
          )}
        </>
      )}
    </div>
  )
}
