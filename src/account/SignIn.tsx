import { ArrowLeft } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'

import { Button } from '../components/Button'
import { FormError, Input } from '../components/Field'
import { Card, Container, Kicker } from '../components/ui'
import { useToast } from '../components/Toast'
import type { UserSessionDTO, WorkspaceRole } from '../contracts/auth'
import { authApi, WORKSPACE_HOME } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { validateLogin } from '../shared/validation'

/*
  One sign-in for everyone: email and password. Accounts are created by the
  academy office, which hands each person a one-time link to choose their
  password; there is no registration here.

  /learn/signin and /teach/signin render this page too, and ask to open the
  workspace they belong to when the account holds it. A `next` path inside
  FADEC is honoured after sign-in; anything else is ignored.
*/
const COPY: Record<WorkspaceRole | 'ANY', { kicker: string; title: string; body: string }> = {
  ANY: { kicker: 'FADEC accounts', title: 'Sign in to FADEC', body: 'Students, instructors and the academy office all sign in here.' },
  STUDENT: { kicker: 'Student portal', title: 'Your assignments, in one place', body: 'Sign in to see the assignments and quizzes for the courses you are enrolled in.' },
  TEACHER: { kicker: 'Teaching studio', title: 'Sign in to teach', body: 'Your courses, lectures, assignments and marking, behind your academy account.' },
  ACADEMY_ADMIN: { kicker: 'Academy admin', title: 'Academy office', body: 'Manage the academy’s accounts.' },
}

const safeNext = (value: string | null) => (value && value.startsWith('/') && !value.startsWith('//') ? value : null)

export function SignIn({ workspace }: { workspace?: WorkspaceRole }) {
  const copy = COPY[workspace ?? 'ANY']
  useDocumentTitle(`${copy.kicker} · Sign in`)
  const navigate = useNavigate()
  const toast = useToast()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [checking, setChecking] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [loading, setLoading] = useState(false)

  const land = (session: UserSessionDTO) => {
    const target = workspace && session.availableWorkspaces.includes(workspace) ? workspace : session.activeWorkspace
    navigate(next ?? WORKSPACE_HOME[target], { replace: true })
  }

  // Already signed in: there is nothing to sign in to.
  useEffect(() => {
    let cancelled = false
    authApi.get<UserSessionDTO>('/api/auth/session').then((res) => {
      if (cancelled) return
      if (res.ok) land(res.data)
      else setChecking(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs = validateLogin({ email, password })
    setErrors(errs)
    setFormError('')
    if (Object.keys(errs).length) return
    setLoading(true)
    const res = await authApi.post<UserSessionDTO>('/api/auth/signin', { email, password, workspace })
    setLoading(false)
    if (!res.ok) {
      setErrors(res.fieldErrors ?? {})
      setFormError(res.error)
      setPassword('')
      return
    }
    toast(`Signed in as ${res.data.user.name}`)
    land(res.data)
  }

  return (
    <section className="border-b border-line py-12 md:py-20">
      <Container className="grid max-w-[1100px] gap-10 md:grid-cols-[1.05fr_0.95fr] md:items-center">
        <div className="flex flex-col gap-4">
          <Kicker>{copy.kicker}</Kicker>
          <h1 className="font-display text-[40px] leading-[1.02] tracking-[-0.015em] md:text-[54px]">{copy.title}</h1>
          <p className="max-w-[48ch] text-[16px] leading-relaxed text-muted">{copy.body}</p>
          <Link to="/" className="inline-flex min-h-10 items-center gap-2 text-[13.5px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
            <ArrowLeft className="size-4" aria-hidden />
            Back to the home page
          </Link>
        </div>

        <Card className="p-6 md:p-8">
          {checking ? (
            <p role="status" className="text-[13.5px] text-muted">
              Checking your session…
            </p>
          ) : (
            <form onSubmit={submit} noValidate className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <h2 className="font-display text-[22px] leading-tight">Sign in</h2>
                <p className="text-[13px] text-muted">Accounts are created by the academy office.</p>
              </div>
              <Input label="Email" type="email" autoComplete="username" value={email} error={errors.email} onChange={(e) => setEmail(e.target.value)} />
              <Input
                label="Password"
                type="password"
                autoComplete="current-password"
                value={password}
                error={errors.password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {formError && <FormError>{formError}</FormError>}
              <Button type="submit" size="lg" loading={loading}>
                Sign in
              </Button>
              <p className="border-t border-line pt-4 text-[12px] leading-relaxed text-muted">
                Forgotten your password, or never set one? Ask the academy office for a one-time link. Sessions end after 12 hours, or 2 hours without use.
              </p>
            </form>
          )}
        </Card>
      </Container>
    </section>
  )
}
