import { BookOpen, Copy, KeyRound, LogOut, Pencil, UserPlus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'

import { fmtDateTime } from '../account/format'
import { useSession } from '../account/session'
import { Button } from '../components/Button'
import { Checkbox, FormError, Input, Select } from '../components/Field'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { Badge, Card, EmptyState, Kicker, Skeleton } from '../components/ui'
import type { AdminAccountDTO, AdminActionDTO, AssignableRole, CreateAccountResultDTO, PasswordLinkDTO, UpdateAccountRequestDTO } from '../contracts/auth'
import type { LinkEmailDTO } from '../contracts/email'
import { authApi } from '../lib/auth-api'
import { StudentCoursesModal } from './StudentCourses'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { AnimatedHeading } from '../components/effects'

/*
  /admin/accounts: the academy office's list of accounts.

  Creating an account produces a one-time set-up link, shown once, for the
  admin to hand over: the person chooses their own password there. Reset links
  work the same way. Nothing here ever shows or sets a password.
*/
const ROLE_LABEL: Record<AssignableRole, string> = { ACADEMY_ADMIN: 'Admin', TEACHER: 'Teacher', STUDENT: 'Student' }
const ROLES: AssignableRole[] = ['ACADEMY_ADMIN', 'TEACHER', 'STUDENT']

const ACTION_LABEL: Record<AdminActionDTO['action'], string> = {
  ACCOUNT_CREATED: 'Created account',
  ACCOUNT_UPDATED: 'Updated account',
  ACCOUNT_SUSPENDED: 'Suspended',
  ACCOUNT_REACTIVATED: 'Reactivated',
  ROLES_CHANGED: 'Changed roles',
  PASSWORD_LINK_CREATED: 'Created a password link',
  SESSIONS_REVOKED: 'Signed out everywhere',
  COURSE_CREATED: 'Created course',
  COURSE_UPDATED: 'Edited course',
  COURSE_REASSIGNED: 'Changed instructor',
  COURSE_ARCHIVED: 'Archived course',
  COURSE_RESTORED: 'Restored course',
  STUDENTS_ENROLLED: 'Enrolled students',
  STUDENT_WITHDRAWN: 'Withdrew a student',
  ATTENDANCE_CORRECTED: 'Corrected attendance',
  ANNOUNCEMENT_PUBLISHED: 'Published an announcement',
  ANNOUNCEMENT_WITHDRAWN: 'Withdrew an announcement',
  FILES_PURGED: 'Purged removed files',
}

type Load<T> = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; items: T[] }

export function AdminAccounts() {
  useDocumentTitle('Accounts · Academy admin')
  const { session } = useSession()
  const toast = useToast()
  const [accounts, setAccounts] = useState<Load<AdminAccountDTO>>({ status: 'loading' })
  const [actions, setActions] = useState<Load<AdminActionDTO>>({ status: 'loading' })
  const [filter, setFilter] = useState<'ALL' | AssignableRole>('ALL')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<AdminAccountDTO | null>(null)
  const [link, setLink] = useState<LinkValue | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [courses, setCourses] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      authApi.get<{ items: AdminAccountDTO[] }>('/api/admin/accounts'),
      authApi.get<{ items: AdminActionDTO[] }>('/api/admin/actions'),
    ])
    setAccounts(a.ok ? { status: 'ready', items: a.data.items } : { status: 'error', error: a.error })
    setActions(b.ok ? { status: 'ready', items: b.data.items } : { status: 'error', error: b.error })
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const shown = useMemo(
    () => (accounts.status === 'ready' ? accounts.items.filter((a) => filter === 'ALL' || a.roles.includes(filter)) : []),
    [accounts, filter],
  )

  async function newLink(account: AdminAccountDTO) {
    setBusy(`link-${account.id}`)
    const res = await authApi.post<{ link: PasswordLinkDTO; email: LinkEmailDTO | null }>(`/api/admin/accounts/${account.id}/password-link`, {})
    setBusy(null)
    if (!res.ok) return toast(res.error)
    setLink({ link: res.data.link, account, email: res.data.email })
    load()
  }

  async function endSessions(account: AdminAccountDTO) {
    setBusy(`end-${account.id}`)
    const res = await authApi.post<{ ended: number }>(`/api/admin/accounts/${account.id}/revoke-sessions`, {})
    setBusy(null)
    if (!res.ok) return toast(res.error)
    toast(`${account.name}: ${res.data.ended} session${res.data.ended === 1 ? '' : 's'} ended`)
    load()
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Kicker>Academy admin</Kicker>
          <h1 className="font-display text-[34px] leading-tight"><AnimatedHeading text="Accounts" /></h1>
          <p className="max-w-[60ch] text-[14px] text-muted">
            Create accounts for students, instructors and the office. Each person gets a one-time link to choose their own password.
          </p>
        </div>
        <Button icon={<UserPlus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
          New account
        </Button>
      </div>

      <Card className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Select label="Show" hideLabel value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="w-48">
            <option value="ALL">Everyone</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}s
              </option>
            ))}
          </Select>
          {accounts.status === 'ready' && <span className="text-[12.5px] text-muted">{shown.length} shown</span>}
        </div>

        {accounts.status === 'loading' && <Skeleton className="h-48" />}
        {accounts.status === 'error' && <FormError>{accounts.error}</FormError>}
        {accounts.status === 'ready' && shown.length === 0 && <EmptyState title="No accounts here" body="Create one with New account." />}
        {accounts.status === 'ready' && shown.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-[11px] tracking-[0.12em] text-muted uppercase">
                  <th className="py-2 pr-3 font-semibold">Person</th>
                  <th className="py-2 pr-3 font-semibold">Roles</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Last sign-in</th>
                  <th className="py-2 font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((a) => (
                  <tr key={a.id} className="border-b border-line align-top">
                    <td className="py-3 pr-3">
                      <span className="block font-medium">{a.name}</span>
                      <span className="block text-muted">{a.email}</span>
                      {a.studentNo && <span className="figures block text-[12px] text-muted">{a.studentNo}</span>}
                    </td>
                    <td className="py-3 pr-3">
                      <span className="flex flex-wrap gap-1">
                        {a.roles.length ? a.roles.map((r) => <Badge key={r}>{ROLE_LABEL[r as AssignableRole] ?? r}</Badge>) : <span className="text-muted">None</span>}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="flex flex-col gap-1">
                        <Badge tone={a.status === 'ACTIVE' ? 'lime' : 'danger'}>{a.status === 'ACTIVE' ? 'Active' : 'Suspended'}</Badge>
                        {!a.hasPassword && <span className="text-[12px] text-muted">No password yet</span>}
                        {a.activeSessions > 0 && <span className="text-[12px] text-muted">{a.activeSessions} signed in</span>}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-muted">{a.lastSignInAt ? fmtDateTime(a.lastSignInAt) : 'Never'}</td>
                    <td className="py-3">
                      <span className="flex flex-wrap justify-end gap-1">
                        <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" aria-hidden />} onClick={() => setEditing(a)}>
                          Edit
                        </Button>
                        {a.studentProfileId && (
                          <Button size="sm" variant="ghost" icon={<BookOpen className="size-3.5" aria-hidden />} onClick={() => setCourses(a.studentProfileId)}>
                            Courses
                          </Button>
                        )}
                        {a.status === 'ACTIVE' && (
                          <Button size="sm" variant="ghost" icon={<KeyRound className="size-3.5" aria-hidden />} loading={busy === `link-${a.id}`} onClick={() => newLink(a)}>
                            {a.hasPassword ? 'Reset link' : 'Set-up link'}
                          </Button>
                        )}
                        {a.activeSessions > 0 && a.id !== session.user.id && (
                          <Button size="sm" variant="ghost" icon={<LogOut className="size-3.5" aria-hidden />} loading={busy === `end-${a.id}`} onClick={() => endSessions(a)}>
                            Sign out
                          </Button>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="flex flex-col gap-3 p-5">
        <h2 className="font-display text-[22px] leading-tight">Recent changes</h2>
        {actions.status === 'loading' && <Skeleton className="h-24" />}
        {actions.status === 'error' && <FormError>{actions.error}</FormError>}
        {actions.status === 'ready' && actions.items.length === 0 && <p className="text-[13px] text-muted">No account changes yet.</p>}
        {actions.status === 'ready' && actions.items.length > 0 && (
          <ul className="flex flex-col divide-y divide-line border-y border-line text-[13px]">
            {actions.items.slice(0, 30).map((item) => (
              <li key={item.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{ACTION_LABEL[item.action]}</span>
                  {item.targetCourse && <span className="text-muted"> · {item.targetCourse}</span>}
                  {item.targetEmail && <span className="text-muted"> · {item.targetEmail}</span>}
                  {item.detail && <span className="text-muted"> · {item.detail}</span>}
                </span>
                <span className="text-[12px] text-muted">
                  {item.actorEmail}, {fmtDateTime(item.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {creating && (
        <AccountForm
          onClose={() => setCreating(false)}
          onCreated={(result) => {
            setCreating(false)
            setLink({ link: result.link, account: result.account, email: result.email })
            load()
          }}
        />
      )}
      {editing && (
        <AccountForm
          account={editing}
          self={editing.id === session.user.id}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            toast('Account updated')
            load()
          }}
        />
      )}
      {link && <LinkModal value={link} onClose={() => setLink(null)} />}
      {courses && (
        <StudentCoursesModal
          studentId={courses}
          onClose={() => {
            setCourses(null)
            load()
          }}
        />
      )}
    </div>
  )
}

type FormProps = {
  account?: AdminAccountDTO
  self?: boolean
  onClose: () => void
  onCreated?: (result: CreateAccountResultDTO) => void
  onSaved?: () => void
}

function AccountForm({ account, self = false, onClose, onCreated, onSaved }: FormProps) {
  const [email, setEmail] = useState(account?.email ?? '')
  const [name, setName] = useState(account?.name ?? '')
  const [roles, setRoles] = useState<AssignableRole[]>((account?.roles as AssignableRole[] | undefined) ?? [])
  const [status, setStatus] = useState<'ACTIVE' | 'SUSPENDED'>(account?.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE')
  const [studentNo, setStudentNo] = useState('')
  const [cohort, setCohort] = useState('')
  const [department, setDepartment] = useState('')
  const [headline, setHeadline] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const needsTeacher = roles.includes('TEACHER') && !account?.teacherProfileId
  const needsStudent = roles.includes('STUDENT') && !account?.studentProfileId
  const toggle = (role: AssignableRole) => setRoles((r) => (r.includes(role) ? r.filter((x) => x !== role) : ROLES.filter((x) => x === role || r.includes(x))))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setErrors({})
    setFormError('')
    const profile = {
      ...(needsTeacher ? { teacher: { department, headline } } : {}),
      ...(needsStudent ? { student: { studentNo, cohort } } : {}),
    }
    const res = account
      ? await authApi.patch<AdminAccountDTO>(`/api/admin/accounts/${account.id}`, { name, roles, status, ...profile } satisfies UpdateAccountRequestDTO)
      : await authApi.post<CreateAccountResultDTO>('/api/admin/accounts', { email, name, roles, ...profile })
    setSaving(false)
    if (!res.ok) {
      setErrors(res.fieldErrors ?? {})
      setFormError(res.error)
      return
    }
    if (account) onSaved?.()
    else onCreated?.(res.data as CreateAccountResultDTO)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={account ? `Edit ${account.name}` : 'New account'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="account-form" loading={saving}>
            {account ? 'Save changes' : 'Create account'}
          </Button>
        </>
      }
    >
      <form id="account-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        {account ? (
          <p className="text-[13px] text-muted">{account.email}</p>
        ) : (
          <Input label="Email" type="email" autoComplete="off" value={email} error={errors.email} onChange={(e) => setEmail(e.target.value)} />
        )}
        <Input label="Name" value={name} error={errors.name} onChange={(e) => setName(e.target.value)} />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-medium">Roles</legend>
          {ROLES.map((role) => (
            <Checkbox key={role} label={ROLE_LABEL[role]} checked={roles.includes(role)} disabled={self && role === 'ACADEMY_ADMIN'} onChange={() => toggle(role)} />
          ))}
          {errors.roles && <FormError>{errors.roles}</FormError>}
        </fieldset>

        {needsTeacher && (
          <fieldset className="flex flex-col gap-3 border-t border-line pt-3">
            <legend className="text-[13px] font-medium">Teaching profile</legend>
            <p className="text-[12px] text-muted">Not needed when a teacher record with this email already exists: it is linked instead.</p>
            <Input label="Department" value={department} error={errors['teacher.department']} onChange={(e) => setDepartment(e.target.value)} />
            <Input label="Role line" hint="e.g. Meteorology instructor" value={headline} error={errors['teacher.headline']} onChange={(e) => setHeadline(e.target.value)} />
          </fieldset>
        )}
        {needsStudent && (
          <fieldset className="flex flex-col gap-3 border-t border-line pt-3">
            <legend className="text-[13px] font-medium">Student record</legend>
            <p className="text-[12px] text-muted">Not needed when a student record with this email already exists: it is linked instead.</p>
            <Input label="Student number" placeholder="PPL-27-00001" value={studentNo} error={errors['student.studentNo']} onChange={(e) => setStudentNo(e.target.value)} />
            <Input label="Cohort" placeholder="PPL 2027-A" value={cohort} error={errors['student.cohort']} onChange={(e) => setCohort(e.target.value)} />
          </fieldset>
        )}

        {account && !self && (
          <Select label="Status" value={status} error={errors.status} onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'SUSPENDED')}>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended (signs them out everywhere)</option>
          </Select>
        )}
        {formError && !Object.keys(errors).length && <FormError>{formError}</FormError>}
      </form>
    </Modal>
  )
}

export type LinkValue = { link: PasswordLinkDTO; account: Pick<AdminAccountDTO, 'name' | 'email'>; email?: LinkEmailDTO | null }

export function LinkModal({ value, onClose }: { value: LinkValue; onClose: () => void }) {
  const toast = useToast()
  const { link, account } = value
  const emailed = value.email?.status === 'QUEUED'

  async function copy() {
    try {
      await navigator.clipboard.writeText(link.url)
      toast('Link copied')
    } catch {
      toast('Copy failed: select the link and copy it')
    }
  }

  return (
    <Modal open onClose={onClose} title={link.purpose === 'SET_UP' ? 'Set-up link' : 'Reset link'} footer={<Button onClick={onClose}>Done</Button>}>
      <div className="flex flex-col gap-4">
        <p className="text-[13.5px]">
          {emailed ? (
            <>
              This link has also been emailed to <strong>{account.name}</strong> ({value.email!.to}). Check its progress under Email.
            </>
          ) : (
            <>
              Give this link to <strong>{account.name}</strong> ({account.email}).
            </>
          )}{' '}
          It works once, until {fmtDateTime(link.expiresAt)}, and any earlier link for this account no longer works.
        </p>
        <Input label="Link" readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} />
        <Button variant="secondary" icon={<Copy className="size-4" aria-hidden />} onClick={copy} className="self-start">
          Copy link
        </Button>
        <p className="text-[12px] text-muted">
          It is shown only now: FADEC keeps only a fingerprint of it.{' '}
          {emailed ? 'If the email does not arrive, copy the link and send it through a channel you trust.' : 'Email is off in this environment, so send it yourself through a channel you trust.'}
        </p>
      </div>
    </Modal>
  )
}
