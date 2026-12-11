import { useEffect, useState, type FormEvent } from 'react'

import { Button } from '../components/Button'
import { FormError, Input } from '../components/Field'
import { Card, Container, Kicker } from '../components/ui'
import type { PasswordLinkInfoDTO } from '../contracts/auth'
import { authApi, SIGN_IN } from '../lib/auth-api'
import { fmtDateTime } from './format'
import { useDocumentTitle } from '../lib/useDocumentTitle'

/*
  /account/password#token=…: the page a one-time set-up or reset link opens.

  The token sits in the URL fragment, which browsers never send to a server,
  and is removed from the address bar as soon as the page has read it. The page
  checks the link first, so a used or expired link says so before anyone types
  a new password.
*/
type State =
  | { status: 'checking' }
  | { status: 'invalid'; error: string }
  | { status: 'ready'; info: PasswordLinkInfoDTO }
  | { status: 'done'; email: string }

const MIN = 12

function readToken(): string {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname)
  return token
}

export function SetPassword() {
  useDocumentTitle('Choose your password')
  const [token] = useState(readToken)
  const [state, setState] = useState<State>({ status: 'checking' })
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!token) {
      setState({ status: 'invalid', error: 'This page needs the link the academy office gave you. Open that link again.' })
      return
    }
    let cancelled = false
    authApi.post<PasswordLinkInfoDTO>('/api/auth/password-link/check', { token }).then((res) => {
      if (cancelled) return
      setState(res.ok ? { status: 'ready', info: res.data } : { status: 'invalid', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [token])

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (password.length < MIN) errs.password = `Use at least ${MIN} characters.`
    else if (confirm !== password) errs.confirm = 'The two passwords do not match.'
    setErrors(errs)
    setFormError('')
    if (Object.keys(errs).length) return
    setSaving(true)
    const res = await authApi.post<{ ok: true; email: string }>('/api/auth/password-link', { token, password })
    setSaving(false)
    if (!res.ok) {
      if (res.status === 404) setState({ status: 'invalid', error: res.error })
      setErrors(res.fieldErrors ?? {})
      setFormError(res.fieldErrors ? '' : res.error)
      return
    }
    setState({ status: 'done', email: res.data.email })
  }

  return (
    <section className="border-b border-line py-12 md:py-20">
      <Container className="max-w-[560px]">
        <Card className="flex flex-col gap-5 p-6 md:p-8">
          <Kicker>FADEC accounts</Kicker>
          {state.status === 'checking' && (
            <p role="status" className="text-[13.5px] text-muted">
              Checking your link…
            </p>
          )}

          {state.status === 'invalid' && (
            <>
              <h1 className="font-display text-[28px] leading-tight">This link cannot be used</h1>
              <FormError>{state.error}</FormError>
              <p className="text-[13.5px] text-muted">Links work once. Set-up links last 72 hours and reset links one hour.</p>
              <Button to={SIGN_IN} variant="secondary">
                Go to sign-in
              </Button>
            </>
          )}

          {state.status === 'ready' && (
            <form onSubmit={submit} noValidate className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <h1 className="font-display text-[28px] leading-tight">{state.info.purpose === 'SET_UP' ? 'Choose your password' : 'Choose a new password'}</h1>
                <p className="text-[13.5px] text-muted">
                  For <strong className="text-fg">{state.info.name}</strong> ({state.info.email}). This link works until {fmtDateTime(state.info.expiresAt)}.
                </p>
              </div>
              {/* Lets password managers file the new password under the right account. */}
              <input type="email" name="username" autoComplete="username" value={state.info.email} readOnly hidden />
              <Input
                label="New password"
                type="password"
                autoComplete="new-password"
                hint={`At least ${MIN} characters. A few unrelated words work well.`}
                value={password}
                error={errors.password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Input label="Repeat the password" type="password" autoComplete="new-password" value={confirm} error={errors.confirm} onChange={(e) => setConfirm(e.target.value)} />
              {formError && <FormError>{formError}</FormError>}
              <Button type="submit" size="lg" loading={saving}>
                Save password
              </Button>
              {state.info.purpose === 'RESET' && <p className="text-[12px] text-muted">Saving signs you out on every device. Sign in again with the new password.</p>}
            </form>
          )}

          {state.status === 'done' && (
            <>
              <h1 className="font-display text-[28px] leading-tight">Password saved</h1>
              <p className="text-[13.5px] text-muted">
                You can now sign in as <strong className="text-fg">{state.email}</strong>.
              </p>
              <Button to={SIGN_IN}>Sign in</Button>
            </>
          )}
        </Card>
      </Container>
    </section>
  )
}
