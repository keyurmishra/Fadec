import { BookPlus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { fmtDateTime } from '../account/format'
import { Button } from '../components/Button'
import { FormError, Input, Select, Textarea } from '../components/Field'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { Badge, Card, EmptyState, Kicker, Skeleton } from '../components/ui'
import type { CourseLevel } from '../contracts/catalog'
import { COURSE_LEVELS, type AdminCourseDetailDTO, type AdminCourseDTO, type AdminCourseListDTO, type CourseInputDTO, type InstructorOptionDTO } from '../contracts/enrolment'
import { authApi } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { COURSE_STATUS_LABEL, COURSE_STATUS_TONE, LEVEL_LABEL } from './labels'
import { AnimatedHeading } from '../components/effects'

/*
  /admin/courses: every course, who teaches it and how many are enrolled. The
  office creates a course and assigns its instructor; the teacher then builds
  and publishes it in the studio. Archived courses are listed last.
*/
type Load = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; data: AdminCourseListDTO }

export function AdminCourses() {
  useDocumentTitle('Courses · Academy admin')
  const navigate = useNavigate()
  const toast = useToast()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [showArchived, setShowArchived] = useState(false)
  const [creating, setCreating] = useState(false)

  const fetchList = useCallback(async () => {
    const res = await authApi.get<AdminCourseListDTO>('/api/admin/courses')
    setLoad(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
  }, [])

  useEffect(() => {
    fetchList()
  }, [fetchList])

  const items = useMemo(() => (load.status === 'ready' ? load.data.items.filter((c) => showArchived || c.status !== 'ARCHIVED') : []), [load, showArchived])
  const archivedCount = load.status === 'ready' ? load.data.items.filter((c) => c.status === 'ARCHIVED').length : 0

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Kicker>Academy admin</Kicker>
          <h1 className="font-display text-[34px] leading-tight"><AnimatedHeading text="Courses" /></h1>
          <p className="max-w-[64ch] text-[14px] text-muted">
            Create courses, choose who teaches them and enrol students. The instructor builds the curriculum and publishes it from the teaching studio.
          </p>
        </div>
        <Button icon={<BookPlus className="size-4" aria-hidden />} onClick={() => setCreating(true)} disabled={load.status !== 'ready'}>
          New course
        </Button>
      </div>

      <Card className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {archivedCount > 0 ? (
            <label className="inline-flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="size-4 accent-[#0f2137]" />
              Show archived ({archivedCount})
            </label>
          ) : (
            <span />
          )}
          {load.status === 'ready' && <span className="text-[12.5px] text-muted">{items.length} shown</span>}
        </div>
        {load.status === 'loading' && <Skeleton className="h-48" />}
        {load.status === 'error' && <FormError>{load.error}</FormError>}
        {load.status === 'ready' && items.length === 0 && <EmptyState title="No courses yet" body="Create the first one with New course." />}
        {load.status === 'ready' && items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-[11px] tracking-[0.12em] text-muted uppercase">
                  <th className="py-2 pr-3 font-semibold">Course</th>
                  <th className="py-2 pr-3 font-semibold">Instructor</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 text-right font-semibold">Enrolled</th>
                  <th className="py-2 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id} className="border-b border-line align-top">
                    <td className="py-3 pr-3">
                      <Link to={`/admin/courses/${c.id}`} className="block font-medium underline-offset-2 hover:underline">
                        {c.title}
                      </Link>
                      <span className="block text-muted">
                        {c.category} · {LEVEL_LABEL[c.level]}
                      </span>
                    </td>
                    <td className="py-3 pr-3">{c.instructor.name}</td>
                    <td className="py-3 pr-3">
                      <Badge tone={COURSE_STATUS_TONE[c.status]}>{COURSE_STATUS_LABEL[c.status]}</Badge>
                    </td>
                    <td className="figures py-3 pr-3 text-right">
                      {c.activeCount}
                      {c.withdrawnCount > 0 && <span className="block text-[12px] text-muted">{c.withdrawnCount} withdrawn</span>}
                    </td>
                    <td className="py-3 text-muted">{fmtDateTime(c.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {creating && load.status === 'ready' && (
        <CourseForm
          instructors={load.data.instructors}
          categories={load.data.categories}
          onClose={() => setCreating(false)}
          onSaved={(course) => {
            setCreating(false)
            toast(`Created ${course.title}, a draft in ${course.instructor.name}’s studio`)
            navigate(`/admin/courses/${course.id}`)
          }}
        />
      )}
    </div>
  )
}

type FormProps = {
  course?: AdminCourseDTO
  instructors: InstructorOptionDTO[]
  categories: string[]
  onClose: () => void
  onSaved: (course: AdminCourseDetailDTO) => void
}

/** Create a course, or edit one (only the fields that changed are sent). */
export function CourseForm({ course, instructors, categories, onClose, onSaved }: FormProps) {
  const [title, setTitle] = useState(course?.title ?? '')
  const [summary, setSummary] = useState(course?.summary ?? '')
  const [category, setCategory] = useState(course?.category ?? '')
  const [level, setLevel] = useState<CourseLevel>(course?.level ?? 'INTRODUCTORY')
  const [instructorId, setInstructorId] = useState(course?.instructor.teacherId ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const moving = course && instructorId !== course.instructor.teacherId

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setErrors({})
    setFormError('')
    const full: CourseInputDTO = { title, summary, category, level, instructorId }
    const res = course
      ? await authApi.patch<AdminCourseDetailDTO>(
          `/api/admin/courses/${course.id}`,
          Object.fromEntries(Object.entries(full).filter(([k, v]) => v !== (k === 'instructorId' ? course.instructor.teacherId : course[k as keyof AdminCourseDTO]))),
        )
      : await authApi.post<AdminCourseDetailDTO>('/api/admin/courses', full)
    setSaving(false)
    if (res.ok) return onSaved(res.data)
    setErrors(res.fieldErrors ?? {})
    setFormError(res.fieldErrors ? '' : res.error)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={course ? `Edit ${course.title}` : 'New course'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="course-form" loading={saving}>
            {course ? 'Save changes' : 'Create course'}
          </Button>
        </>
      }
    >
      <form id="course-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Input label="Title" value={title} error={errors.title} onChange={(e) => setTitle(e.target.value)} data-autofocus />
        <Textarea label="Summary" hint="One or two sentences students see on the course." rows={3} value={summary} error={errors.summary} onChange={(e) => setSummary(e.target.value)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Category" list="course-categories" value={category} error={errors.category} onChange={(e) => setCategory(e.target.value)} />
          <datalist id="course-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Select label="Level" value={level} error={errors.level} onChange={(e) => setLevel(e.target.value as CourseLevel)}>
            {COURSE_LEVELS.map((l) => (
              <option key={l} value={l}>
                {LEVEL_LABEL[l]}
              </option>
            ))}
          </Select>
        </div>
        <Select label="Instructor" value={instructorId} error={errors.instructorId} onChange={(e) => setInstructorId(e.target.value)}>
          <option value="">Choose the instructor</option>
          {instructors.map((i) => (
            <option key={i.teacherId} value={i.teacherId} disabled={!i.canTeach}>
              {i.name}
              {i.canTeach ? '' : ' (no active teacher account)'}
            </option>
          ))}
        </Select>
        {moving && (
          <p className="text-[12.5px] text-amber-ink">
            The course, its curriculum, assignments and marking move to the new instructor. {course!.instructor.name} will no longer see it.
          </p>
        )}
        {!course && <p className="text-[12px] text-muted">The course starts as a draft in the instructor’s studio. Students see it only once it is published.</p>}
        {formError && <FormError>{formError}</FormError>}
      </form>
    </Modal>
  )
}
