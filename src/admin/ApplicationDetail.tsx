import { ArrowLeft, BookOpen, UserPlus } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'

import { fmtDateTime } from '../account/format'
import { Button } from '../components/Button'
import { Checkbox, FormError, Input, Textarea } from '../components/Field'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { Badge, Card, EmptyState, Kicker, Skeleton } from '../components/ui'
import type { ApplicationDTO, ApplicationEventDTO, ApplicationStatus, CreateApplicantAccountResultDTO } from '../contracts/admissions'
import type { AuthOptionsDTO } from '../contracts/email'
import { authApi } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { LinkModal, type LinkValue } from './Accounts'
import { StudentCoursesModal } from './StudentCourses'
import { FUNDING_LABEL, STATUS_ACTION, STATUS_LABEL, STATUS_TONE, fmtDay } from './labels'

/*
  /admin/applications/:id: one application with every answer, its history and
  staff notes. Which status changes are offered comes from the server
  (allowedNext); reopening a decision asks for a note, as the server requires.
*/
type Load = { status: 'loading' } | { status: 'missing' } | { status: 'error'; error: string } | { status: 'ready'; app: ApplicationDTO }

export function AdminApplicationDetail() {
  const { id = '' } = useParams()
  const toast = useToast()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [moving, setMoving] = useState<ApplicationStatus | null>(null)
  const [creating, setCreating] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  const [link, setLink] = useState<LinkValue | null>(null)
  useDocumentTitle(load.status === 'ready' ? `${load.app.name} · Applications` : 'Application · Academy admin')

  const fetchApp = useCallback(async () => {
    const res = await authApi.get<ApplicationDTO>(`/api/admin/applications/${encodeURIComponent(id)}`)
    if (res.ok) setLoad({ status: 'ready', app: res.data })
    else setLoad(res.status === 404 ? { status: 'missing' } : { status: 'error', error: res.error })
  }, [id])

  useEffect(() => {
    fetchApp()
  }, [fetchApp])

  const back = (
    <Link to="/admin/applications" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-fg">
      <ArrowLeft className="size-4" aria-hidden />
      All applications
    </Link>
  )

  if (load.status === 'loading') return <Skeleton className="h-96" />
  if (load.status === 'missing')
    return (
      <div className="flex flex-col gap-6">
        {back}
        <EmptyState title="Application not found" body="It may have been mistyped in the address." />
      </div>
    )
  if (load.status === 'error')
    return (
      <div className="flex flex-col gap-6">
        {back}
        <FormError>{load.error}</FormError>
      </div>
    )

  const app = load.app
  const reopening = (to: ApplicationStatus) => to === 'UNDER_REVIEW' && (app.status === 'ACCEPTED' || app.status === 'REJECTED')

  return (
    <div className="flex flex-col gap-8">
      {back}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Kicker>Application {app.ref}</Kicker>
          <h1 className="font-display text-[34px] leading-tight">{app.name}</h1>
          <p className="text-[14px] text-muted">
            {app.programmeTitle}, {app.cohortLabel}. Submitted {fmtDateTime(app.submittedAt)}.
          </p>
          <span className="flex flex-wrap gap-2">
            <Badge tone={STATUS_TONE[app.status]}>{STATUS_LABEL[app.status]}</Badge>
            {app.late && <Badge tone="amber">After the deadline ({fmtDay(app.cohortDeadline)})</Badge>}
            {app.possibleDuplicate && <Badge tone="amber">Possible duplicate</Badge>}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {app.allowedNext.map((to) => (
            <Button key={to} variant={to === 'REJECTED' || reopening(to) ? 'secondary' : 'primary'} onClick={() => setMoving(to)}>
              {reopening(to) ? 'Reopen review' : STATUS_ACTION[to]}
            </Button>
          ))}
          {app.accountSuggestion && (
            <Button icon={<UserPlus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
              Create student account
            </Button>
          )}
        </div>
      </div>

      {app.accountUserId && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-[13.5px]">
          <span>
            A student account was created from this application. Manage it, or issue a new set-up link, under{' '}
            <Link to="/admin/accounts" className="underline underline-offset-2">
              Accounts
            </Link>
            .
          </span>
          {app.studentId && (
            <Button size="sm" variant="secondary" icon={<BookOpen className="size-4" aria-hidden />} onClick={() => setEnrolling(true)}>
              Enrol in a course
            </Button>
          )}
        </Card>
      )}
      {possibleDuplicateNote(app)}

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card className="flex flex-col gap-5 p-5">
          <h2 className="font-display text-[22px] leading-tight">Answers</h2>
          <dl className="grid gap-x-6 gap-y-3 text-[13.5px] sm:grid-cols-2">
            <Answer label="Email">{app.email}</Answer>
            <Answer label="Phone">{app.phone || 'Not given'}</Answer>
            <Answer label="Country of residence">{app.country}</Answer>
            <Answer label="Date of birth">{fmtDay(app.dob)}</Answer>
            <Answer label="Medical certificate">{app.medicalClass}</Answer>
            <Answer label="Licence held">{app.licenceHeld}</Answer>
            <Answer label="Logged hours">{app.loggedHours}</Answer>
            <Answer label="Funding">{FUNDING_LABEL[app.funding] ?? app.funding}</Answer>
            <Answer label="Intake starts">{fmtDay(app.cohortStart)}</Answer>
            <Answer label="Application deadline">{fmtDay(app.cohortDeadline)}</Answer>
          </dl>
          <Answer label="Flying experience">{app.experience || 'Not given'}</Answer>
          <Answer label="Personal statement">{app.statement}</Answer>
        </Card>

        <div className="flex flex-col gap-6">
          <NoteForm id={app.id} onSaved={(next) => setLoad({ status: 'ready', app: next })} />
          <Card className="flex flex-col gap-3 p-5">
            <h2 className="font-display text-[22px] leading-tight">History</h2>
            <ol className="flex flex-col divide-y divide-line border-y border-line text-[13px]">
              {[...app.history].reverse().map((h) => (
                <li key={h.id} className="flex flex-col gap-1 py-2.5">
                  <span className="font-medium">{describe(h)}</span>
                  {h.note && <span className="whitespace-pre-line">{h.note}</span>}
                  <span className="text-[12px] text-muted">
                    {h.actorEmail ?? 'Applicant'}, {fmtDateTime(h.at)}
                  </span>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      {moving && (
        <StatusModal
          app={app}
          to={moving}
          noteRequired={reopening(moving)}
          onClose={() => setMoving(null)}
          onSaved={(next) => {
            setMoving(null)
            setLoad({ status: 'ready', app: next })
            toast(`Marked ${STATUS_LABEL[next.status].toLowerCase()}`)
          }}
          onStale={() => {
            setMoving(null)
            fetchApp()
          }}
        />
      )}
      {creating && app.accountSuggestion && (
        <AccountModal
          app={app}
          onClose={() => setCreating(false)}
          onCreated={(result) => {
            setCreating(false)
            setLink({ link: result.link, account: result.account, email: result.email })
            fetchApp()
          }}
        />
      )}
      {link && <LinkModal value={link} onClose={() => setLink(null)} />}
      {enrolling && app.studentId && <StudentCoursesModal studentId={app.studentId} suggestCategory={categoryFor(app.programme)} onClose={() => setEnrolling(false)} />}
    </div>
  )
}

/** The course category that usually fits the programme applied for. Only a sort hint: every course stays on offer. */
function categoryFor(programme: string) {
  return programme.startsWith('ppl') || programme.startsWith('cpl') ? 'Licence' : 'Rating'
}

function possibleDuplicateNote(app: ApplicationDTO) {
  if (!app.possibleDuplicate) return null
  return (
    <p className="text-[13px] text-muted">
      Another application from {app.email} for this intake exists.{' '}
      <Link to={`/admin/applications?programme=${app.programme}`} className="underline underline-offset-2">
        See this course’s applications
      </Link>
      .
    </p>
  )
}

function describe(h: ApplicationEventDTO) {
  if (h.kind === 'SUBMITTED') return 'Submitted'
  if (h.kind === 'NOTE') return 'Note'
  if (h.kind === 'ACCOUNT_CREATED') return 'Student account created'
  return `${h.fromStatus ? STATUS_LABEL[h.fromStatus] : ''} → ${h.toStatus ? STATUS_LABEL[h.toStatus] : ''}`
}

function Answer({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">{label}</dt>
      <dd className="whitespace-pre-line">{children}</dd>
    </div>
  )
}

function NoteForm({ id, onSaved }: { id: string; onSaved: (app: ApplicationDTO) => void }) {
  const toast = useToast()
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    const res = await authApi.post<ApplicationDTO>(`/api/admin/applications/${id}/notes`, { note })
    setSaving(false)
    if (!res.ok) return setError(res.fieldErrors?.note ?? res.error)
    setNote('')
    setError('')
    onSaved(res.data)
    toast('Note added')
  }

  return (
    <Card className="p-5">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <Textarea label="Add a note" hint="Seen by academy staff only." rows={3} value={note} error={error} onChange={(e) => setNote(e.target.value)} />
        <Button type="submit" variant="secondary" loading={saving} className="self-start">
          Save note
        </Button>
      </form>
    </Card>
  )
}

type StatusProps = {
  app: ApplicationDTO
  to: ApplicationStatus
  noteRequired: boolean
  onClose: () => void
  onSaved: (app: ApplicationDTO) => void
  onStale: () => void
}

function StatusModal({ app, to, noteRequired, onClose, onSaved, onStale }: StatusProps) {
  const toast = useToast()
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const decision = to === 'ACCEPTED' || to === 'REJECTED'
  const [emailOn, setEmailOn] = useState<boolean | null>(null)
  const [notify, setNotify] = useState(true)

  // Whether email works here decides what the modal promises.
  useEffect(() => {
    if (decision) authApi.get<AuthOptionsDTO>('/api/auth/options').then((res) => setEmailOn(res.ok ? res.data.emailReset : false))
  }, [decision])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    const res = await authApi.post<ApplicationDTO>(`/api/admin/applications/${app.id}/status`, { status: to, note, notify: decision && emailOn ? notify : false })
    setSaving(false)
    if (res.ok) return onSaved(res.data)
    if (res.status === 409) {
      toast(res.error)
      return onStale()
    }
    setError(res.fieldErrors?.note ?? res.fieldErrors?.status ?? res.error)
  }

  const title = noteRequired ? 'Reopen the review' : `${STATUS_ACTION[to]}: ${app.name}`
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="status-form" loading={saving}>
            {noteRequired ? 'Reopen' : STATUS_ACTION[to]}
          </Button>
        </>
      }
    >
      <form id="status-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p className="text-[13.5px]">
          {to === 'ACCEPTED' && 'Accepting does not create an account. You can create the student’s account next, from this page.'}
          {to === 'REJECTED' && emailOn === false && 'Email is off in this environment, so the applicant is not told automatically: contact them yourself.'}
          {to === 'UNDER_REVIEW' && !noteRequired && 'Marks the application as being reviewed.'}
          {noteRequired && `This application was ${STATUS_LABEL[app.status].toLowerCase()}. Say why the decision is being reopened.`}
        </p>
        <Textarea
          label={noteRequired ? 'Reason' : 'Note'}
          optional={!noteRequired}
          rows={3}
          value={note}
          error={error}
          onChange={(e) => setNote(e.target.value)}
        />
        {decision && emailOn && (
          <Checkbox
            label={`Email ${app.email} about this decision. The note above is not included.`}
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
          />
        )}
      </form>
    </Modal>
  )
}

function AccountModal({ app, onClose, onCreated }: { app: ApplicationDTO; onClose: () => void; onCreated: (result: CreateApplicantAccountResultDTO) => void }) {
  const [studentNo, setStudentNo] = useState(app.accountSuggestion?.studentNo ?? '')
  const [cohort, setCohort] = useState(app.accountSuggestion?.cohort ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    const res = await authApi.post<CreateApplicantAccountResultDTO>(`/api/admin/applications/${app.id}/account`, { studentNo, cohort })
    setSaving(false)
    if (res.ok) return onCreated(res.data)
    setErrors(res.fieldErrors ?? {})
    setFormError(res.fieldErrors ? '' : res.error)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Create student account"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="applicant-account-form" loading={saving}>
            Create account
          </Button>
        </>
      }
    >
      <form id="applicant-account-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p className="text-[13.5px]">
          A student account for <strong>{app.name}</strong> ({app.email}). You get a one-time link to send them, where they choose their own password.
        </p>
        <Input label="Student number" value={studentNo} error={errors['student.studentNo']} onChange={(e) => setStudentNo(e.target.value)} />
        <Input label="Cohort" value={cohort} error={errors['student.cohort']} onChange={(e) => setCohort(e.target.value)} />
        <p className="text-[12px] text-muted">Course enrolment is not set up from here yet.</p>
        {formError && <FormError>{formError}</FormError>}
      </form>
    </Modal>
  )
}
