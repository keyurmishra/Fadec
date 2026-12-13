import { LogOut, MonitorSmartphone } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'

import { Button } from '../components/Button'
import { Checkbox, FormError, Input } from '../components/Field'
import { Badge, Card, Container, Kicker, Skeleton } from '../components/ui'
import { useToast } from '../components/Toast'
import type { SessionDeviceDTO, UserSessionDTO, WorkspaceRole } from '../contracts/auth'
import type { EmailPreferencesDTO } from '../contracts/email'
import { authApi, signOut, SIGN_IN, WORKSPACE_HOME, WORKSPACE_LABEL } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { fmtDateTime } from './format'
import { useSession } from './session'

/*
  /account: the signed-in person's own account. Which workspaces they can open,
  their password, which emails they receive, and every device signed in to
  the account, each of which they can sign out.
*/
export function Account() {
  useDocumentTitle('Your account')
  const { session } = useSession()
  const navigate = useNavigate()
  const toast = useToast()
  const [leaving, setLeaving] = useState(false)

  async function leave() {
    setLeaving(true)
    await signOut()
    toast('Signed out')
    navigate(SIGN_IN, { replace: true })
  }

  return (
    <section className="py-10 md:py-14">
      <Container className="flex max-w-[860px] flex-col gap-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <Kicker>Your account</Kicker>
            <h1 className="font-display text-[34px] leading-tight">{session.user.name}</h1>
            <p className="text-[14px] text-muted">{session.user.email}</p>
          </div>
          <Button variant="secondary" icon={<LogOut className="size-4" aria-hidden />} loading={leaving} onClick={leave}>
            Sign out
          </Button>
        </div>

        <Workspaces session={session} />
        <EmailPreferences isStudent={session.availableWorkspaces.includes('STUDENT')} />
        <Sessions />
        <ChangePassword email={session.user.email} />
      </Container>
    </section>
  )
}

function Workspaces({ session }: { session: UserSessionDTO }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState<WorkspaceRole | null>(null)
  const [error, setError] = useState('')

  async function open(workspace: WorkspaceRole) {
    setBusy(workspace)
    setError('')
    const res = await authApi.post<UserSessionDTO>('/api/auth/workspace', { workspace })
    setBusy(null)
    if (!res.ok) {
      setError(res.error)
      return
    }
    navigate(WORKSPACE_HOME[workspace])
  }

  return (
    <Card className="flex flex-col gap-4 p-6">
      <h2 className="font-display text-[22px] leading-tight">Workspaces</h2>
      {session.availableWorkspaces.length === 0 ? (
        <p className="text-[13.5px] text-muted">This account cannot open any workspace yet. Ask the academy office.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {session.availableWorkspaces.map((workspace) => (
            <li key={workspace} className="flex items-center justify-between gap-3 py-3">
              <span className="flex items-center gap-2 text-[14px]">
                {WORKSPACE_LABEL[workspace]}
                {workspace === session.activeWorkspace && <Badge>Current</Badge>}
              </span>
              <Button size="sm" variant="secondary" loading={busy === workspace} onClick={() => open(workspace)}>
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <FormError>{error}</FormError>}
    </Card>
  )
}

/*
  What this person is emailed. Password links and application decisions always
  send. Saved as soon as a box changes, and read back from the server.
*/
function EmailPreferences({ isStudent }: { isStudent: boolean }) {
  const toast = useToast()
  const [prefs, setPrefs] = useState<EmailPreferencesDTO | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    authApi.get<EmailPreferencesDTO>('/api/auth/email-preferences').then((res) => (res.ok ? setPrefs(res.data) : setError(res.error)))
  }, [])

  async function change(next: EmailPreferencesDTO) {
    const before = prefs
    setPrefs(next) // shown at once, put back if the server refuses
    setSaving(true)
    setError('')
    const res = await authApi.put<EmailPreferencesDTO>('/api/auth/email-preferences', next)
    setSaving(false)
    if (!res.ok) {
      setPrefs(before)
      return setError(res.error)
    }
    setPrefs(res.data)
    toast('Email preferences saved')
  }

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-[22px] leading-tight">Email</h2>
        <p className="text-[13.5px] text-muted">Choose what we email you about. Password links always arrive by email, and everything is also in the portal.</p>
      </div>
      {!prefs && !error && <Skeleton className="h-16" />}
      {prefs && (
        <div className="flex flex-col gap-3" aria-busy={saving}>
          <Checkbox label="New announcements for my courses and from the academy office" checked={prefs.announcements} disabled={saving} onChange={(e) => change({ ...prefs, announcements: e.target.checked })} />
          {isStudent && <Checkbox label="When a teacher returns my marked work" checked={prefs.marks} disabled={saving} onChange={(e) => change({ ...prefs, marks: e.target.checked })} />}
        </div>
      )}
      {error && <FormError>{error}</FormError>}
    </Card>
  )
}

type SessionsState = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; items: SessionDeviceDTO[] }

function Sessions() {
  const toast = useToast()
  const navigate = useNavigate()
  const [state, setState] = useState<SessionsState>({ status: 'loading' })
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await authApi.get<{ items: SessionDeviceDTO[] }>('/api/auth/sessions')
    setState(res.ok ? { status: 'ready', items: res.data.items } : { status: 'error', error: res.error })
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function end(item: SessionDeviceDTO) {
    setBusy(item.id)
    const res = await authApi.del(`/api/auth/sessions/${item.id}`)
    setBusy(null)
    if (!res.ok) {
      toast(res.error)
      return
    }
    if (item.isCurrent) {
      navigate(SIGN_IN, { replace: true })
      return
    }
    toast('That device is signed out')
    load()
  }

  async function endOthers() {
    setBusy('others')
    const res = await authApi.post<{ ended: number }>('/api/auth/sessions/revoke-others', {})
    setBusy(null)
    if (!res.ok) {
      toast(res.error)
      return
    }
    toast(res.data.ended === 1 ? 'Signed out of 1 other device' : `Signed out of ${res.data.ended} other devices`)
    load()
  }

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-[22px] leading-tight">Signed-in devices</h2>
        {state.status === 'ready' && state.items.length > 1 && (
          <Button size="sm" variant="secondary" loading={busy === 'others'} onClick={endOthers}>
            Sign out everywhere else
          </Button>
        )}
      </div>
      {state.status === 'loading' && <Skeleton className="h-24" />}
      {state.status === 'error' && <FormError>{state.error}</FormError>}
      {state.status === 'ready' && (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {state.items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-3">
              <span className="flex min-w-0 items-start gap-3">
                <MonitorSmartphone className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                <span className="flex flex-col text-[13.5px]">
                  <span className="flex items-center gap-2 font-medium">
                    {item.deviceLabel}
                    {item.isCurrent && <Badge>This device</Badge>}
                  </span>
                  <span className="text-[12.5px] text-muted">
                    Signed in {fmtDateTime(item.createdAt)} · last active {fmtDateTime(item.lastActiveAt)}
                  </span>
                </span>
              </span>
              <Button size="sm" variant="ghost" loading={busy === item.id} onClick={() => end(item)}>
                Sign out
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[12px] text-muted">Location is not recorded. Sessions end after 12 hours, or 2 hours without use.</p>
    </Card>
  )
}

function ChangePassword({ email }: { email: string }) {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!current) errs.currentPassword = 'Enter your current password.'
    if (next.length < 12) errs.newPassword = 'Use at least 12 characters.'
    else if (next !== confirm) errs.confirm = 'The two passwords do not match.'
    setErrors(errs)
    setFormError('')
    if (Object.keys(errs).length) return
    setSaving(true)
    const res = await authApi.post('/api/auth/password', { currentPassword: current, newPassword: next })
    setSaving(false)
    if (!res.ok) {
      setErrors(res.fieldErrors ?? {})
      setFormError(res.fieldErrors ? '' : res.error)
      return
    }
    setCurrent('')
    setNext('')
    setConfirm('')
    toast('Password changed. Your other devices are signed out.')
  }

  return (
    <Card className="p-6">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <h2 className="font-display text-[22px] leading-tight">Change password</h2>
        <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
        <Input label="Current password" type="password" autoComplete="current-password" value={current} error={errors.currentPassword} onChange={(e) => setCurrent(e.target.value)} />
        <Input label="New password" type="password" autoComplete="new-password" hint="At least 12 characters." value={next} error={errors.newPassword} onChange={(e) => setNext(e.target.value)} />
        <Input label="Repeat the new password" type="password" autoComplete="new-password" value={confirm} error={errors.confirm} onChange={(e) => setConfirm(e.target.value)} />
        {formError && <FormError>{formError}</FormError>}
        <Button type="submit" loading={saving} className="self-start">
          Change password
        </Button>
        <p className="text-[12px] text-muted">Changing it signs you out on every other device.</p>
      </form>
    </Card>
  )
}
