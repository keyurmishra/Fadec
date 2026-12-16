import { BookPlus, UserMinus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { fmtDateTime } from '../account/format'
import { Button } from '../components/Button'
import { FormError, Select } from '../components/Field'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { Badge, Skeleton } from '../components/ui'
import type { EnrolResultDTO, StudentEnrolmentsDTO } from '../contracts/enrolment'
import { authApi } from '../lib/auth-api'
import { COURSE_STATUS_LABEL } from './labels'

/*
  One student's courses, opened from Accounts or from an accepted application:
  enrol them in a course, withdraw them, or re-enrol them. The list of courses
  on offer comes from the server (not archived, not already active).
*/
type Load = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; data: StudentEnrolmentsDTO }

export function StudentCoursesModal({ studentId, onClose, suggestCategory }: { studentId: string; onClose: () => void; suggestCategory?: string }) {
  const toast = useToast()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [courseId, setCourseId] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  const fetchIt = useCallback(async () => {
    const res = await authApi.get<StudentEnrolmentsDTO>(`/api/admin/students/${encodeURIComponent(studentId)}/enrolments`)
    setLoad(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
  }, [studentId])

  useEffect(() => {
    fetchIt()
  }, [fetchIt])

  async function enrol() {
    if (!courseId) return setError('Choose a course first.')
    setBusy('enrol')
    setError('')
    const res = await authApi.post<EnrolResultDTO>(`/api/admin/courses/${courseId}/enrolments`, { studentIds: [studentId] })
    setBusy(null)
    if (!res.ok) return setError(res.fieldErrors?.studentIds ?? res.error)
    toast(res.data.reenrolled ? `Re-enrolled in ${res.data.detail.title}` : `Enrolled in ${res.data.detail.title}`)
    setCourseId('')
    fetchIt()
  }

  async function withdraw(id: string, title: string) {
    setBusy(id)
    setError('')
    const res = await authApi.post(`/api/admin/courses/${id}/enrolments/${encodeURIComponent(studentId)}/withdraw`, {})
    setBusy(null)
    if (!res.ok) return setError(res.error)
    toast(`Withdrawn from ${title}. Their work on it is kept.`)
    fetchIt()
  }

  const data = load.status === 'ready' ? load.data : null
  // Courses in the applied-for category first, but every course stays on offer: nothing is assumed to be the syllabus.
  const available = data
    ? [...data.available].sort((a, b) => Number(b.category === suggestCategory) - Number(a.category === suggestCategory) || a.title.localeCompare(b.title))
    : []

  return (
    <Modal open onClose={onClose} title={data ? `Courses: ${data.student.name}` : 'Courses'} footer={<Button onClick={onClose}>Done</Button>}>
      {load.status === 'loading' && <Skeleton className="h-40" />}
      {load.status === 'error' && <FormError>{load.error}</FormError>}
      {data && (
        <div className="flex flex-col gap-5">
          <p className="text-[13px] text-muted">
            {data.student.email}
            {data.student.studentNo ? ` · ${data.student.studentNo}` : ''} · {data.student.cohort}
            {!data.student.hasAccount && ' · No active account: they cannot sign in to see these courses yet.'}
          </p>

          {data.enrolments.length === 0 ? (
            <p className="text-[13.5px]">Not enrolled in any course yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line border-y border-line text-[13.5px]">
              {data.enrolments.map((e) => (
                <li key={e.courseId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="flex flex-col">
                    <span className="font-medium">{e.courseTitle}</span>
                    <span className="text-[12px] text-muted">
                      {e.status === 'ACTIVE' ? `Enrolled ${fmtDateTime(e.enrolledAt)}` : `Withdrawn ${e.statusChangedAt ? fmtDateTime(e.statusChangedAt) : ''}`}
                      {e.courseStatus !== 'PUBLISHED' && ` · course ${COURSE_STATUS_LABEL[e.courseStatus].toLowerCase()}`}
                    </span>
                  </span>
                  {e.status === 'ACTIVE' ? (
                    e.courseStatus !== 'ARCHIVED' && (
                      <Button size="sm" variant="ghost" icon={<UserMinus className="size-3.5" aria-hidden />} loading={busy === e.courseId} onClick={() => withdraw(e.courseId, e.courseTitle)}>
                        Withdraw
                      </Button>
                    )
                  ) : (
                    <Badge>Withdrawn</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}

          {available.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2 border-t border-line pt-4">
              <Select label="Enrol in" value={courseId} onChange={(e) => setCourseId(e.target.value)} className="min-w-64 flex-1">
                <option value="">Choose a course</option>
                {available.map((c) => (
                  <option key={c.courseId} value={c.courseId}>
                    {c.title}
                    {c.status !== 'PUBLISHED' ? ` (${COURSE_STATUS_LABEL[c.status].toLowerCase()})` : ''}
                  </option>
                ))}
              </Select>
              <Button icon={<BookPlus className="size-4" aria-hidden />} loading={busy === 'enrol'} onClick={enrol} className="h-12">
                Enrol
              </Button>
            </div>
          ) : (
            <p className="text-[13px] text-muted">Every open course already has this student.</p>
          )}
          <p className="text-[12px] text-muted">A student sees a course once its teacher publishes it. Withdrawing keeps their submissions and marks.</p>
          {error && <FormError>{error}</FormError>}
        </div>
      )}
    </Modal>
  )
}
