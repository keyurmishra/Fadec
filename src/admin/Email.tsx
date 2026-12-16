import { ChevronDown, RotateCw, Send } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { fmtDateTime } from '../account/format'
import { Button } from '../components/Button'
import { useToast } from '../components/Toast'
import { Badge, Chip, EmptyState, Skeleton, type Tone } from '../components/ui'
import type { EmailKind, EmailOverviewDTO, EmailStatus, OutboxEmailDTO } from '../contracts/email'
import { authApi } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { AnimatedFigure, AnimatedHeading } from '../components/effects'

/*
  /admin/email: the outbox. What this environment does with email (its mode),
  how much of the daily limit is used, and every email with its status. Failed
  emails can be sent again, except password links, whose body is never kept.
  All figures are counts of stored rows.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: EmailOverviewDTO } | { status: 'error'; error: string }
type Result = { result: { sent: number; retrying: number; failed: number; skipped: number; held: number }; overview: EmailOverviewDTO }

const MODE_COPY: Record<EmailOverviewDTO['mode'], { label: string; body: string; tone: Tone }> = {
  LOG: { label: 'Log only', body: 'Emails are written to the Worker log and marked sent. Nothing leaves this machine. Use this locally.', tone: 'amber' },
  RESEND: { label: 'Sending through Resend', body: 'Emails are delivered through Resend from the address below.', tone: 'lime' },
  OFF: { label: 'Off', body: 'Nothing is sent. Each email is kept on record as skipped, so you can see what would have gone out.', tone: 'neutral' },
}

const STATUS_COPY: Record<EmailStatus, { label: string; tone: Tone }> = {
  QUEUED: { label: 'Queued', tone: 'blue' },
  SENDING: { label: 'Sending', tone: 'blue' },
  SENT: { label: 'Sent', tone: 'lime' },
  FAILED: { label: 'Failed', tone: 'danger' },
  SKIPPED: { label: 'Skipped', tone: 'neutral' },
}

const KIND_LABEL: Record<EmailKind, string> = {
  PASSWORD_LINK: 'Password link',
  ANNOUNCEMENT: 'Announcement',
  MARK_RETURNED: 'Mark returned',
  QUIZ_RESULT: 'Quiz result',
  APPLICATION_DECISION: 'Application decision',
  TEST: 'Test',
}

const FILTERS: (EmailStatus | 'ALL')[] = ['ALL', 'QUEUED', 'SENT', 'FAILED', 'SKIPPED']

export function AdminEmail() {
  useDocumentTitle('Email · Academy admin')
  const toast = useToast()
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [filter, setFilter] = useState<EmailStatus | 'ALL'>('ALL')
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await authApi.get<EmailOverviewDTO>(`/api/admin/email${filter === 'ALL' ? '' : `?status=${filter}`}`)
    setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
  }, [filter])

  useEffect(() => {
    load()
  }, [load])

  async function act(key: string, path: string, done: (r: Result['result']) => string) {
    setBusy(key)
    const res = await authApi.post<Result>(path, {})
    setBusy(null)
    if (!res.ok) return toast(res.error)
    toast(done(res.data.result))
    load()
  }

  const summary = (r: Result['result']) =>
    [r.sent && `${r.sent} sent`, r.retrying && `${r.retrying} will retry`, r.failed && `${r.failed} failed`, r.skipped && `${r.skipped} skipped`, r.held && `${r.held} held back`].filter(Boolean).join(', ') ||
    'Nothing was due'

  const data = state.status === 'ready' ? state.data : null
  const mode = data ? MODE_COPY[data.mode] : null

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-[32px] leading-tight"><AnimatedHeading text="Email" /></h1>
          <p className="max-w-[680px] text-[14px] text-muted">
            Password links, announcements, returned marks and application decisions. Each email waits here until it is sent, and failures are retried up to five times.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} loading={busy === 'send'} onClick={() => act('send', '/api/admin/email/send', summary)}>
            Send what is due
          </Button>
          <Button icon={<Send className="size-4" aria-hidden />} loading={busy === 'test'} onClick={() => act('test', '/api/admin/email/test', (r) => (r.sent ? 'Test email sent to you' : `Test email: ${summary(r)}`))}>
            Send me a test email
          </Button>
        </div>
      </div>

      {state.status === 'loading' && <Skeleton className="h-64" />}
      {state.status === 'error' && (
        <p role="alert" className="border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          {state.error}
        </p>
      )}

      {data && mode && (
        <>
          <div className="flex flex-col gap-2 border border-line bg-surface px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] text-muted">This environment</span>
              <Badge tone={mode.tone}>{mode.label}</Badge>
            </div>
            <p className="text-[13.5px]">{mode.body}</p>
            <p className="text-[12.5px] text-muted">From: {data.from ?? 'not set'}</p>
          </div>

          <dl className="grid grid-cols-2 border border-line bg-surface md:grid-cols-4">
            {[
              { label: 'Sent in the last 24 hours', value: `${data.sentLast24h}`, sub: `of a daily limit of ${data.dailyCap}` },
              { label: 'Queued', value: String(data.counts.QUEUED + data.counts.SENDING), sub: 'waiting or retrying' },
              { label: 'Failed', value: String(data.counts.FAILED), sub: 'after retries, or refused' },
              { label: 'Skipped', value: String(data.counts.SKIPPED), sub: 'email off, or expired' },
            ].map((t, i) => (
              <div key={t.label} className={`flex flex-col gap-1 px-5 py-4 ${i ? 'border-l border-line' : ''}`}>
                <dt className="text-[12.5px] text-muted">{t.label}</dt>
                <dd className="figures font-display text-[28px] leading-tight">
                  <AnimatedFigure value={t.value} />
                </dd>
                <dd className="text-[12px] text-muted">{t.sub}</dd>
              </div>
            ))}
          </dl>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-[22px]">Outbox</h2>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
                {FILTERS.map((f) => (
                  <Chip key={f} active={filter === f} onClick={() => setFilter(f)}>
                    {f === 'ALL' ? 'All' : STATUS_COPY[f].label}
                  </Chip>
                ))}
              </div>
            </div>
            {data.items.length ? (
              <ul className="flex flex-col divide-y divide-line border border-line bg-surface">
                {data.items.map((item) => (
                  <OutboxRow
                    key={item.id}
                    item={item}
                    open={open === item.id}
                    onToggle={() => setOpen(open === item.id ? null : item.id)}
                    retrying={busy === item.id}
                    onRetry={() => act(item.id, `/api/admin/email/${item.id}/retry`, (r) => (r.sent ? 'Email sent' : `Queued again: ${summary(r)}`))}
                  />
                ))}
              </ul>
            ) : (
              <EmptyState title="No emails here" body="Emails appear here as soon as something causes one: a password link, a published announcement, a returned mark or an application decision." />
            )}
            <p className="text-[12px] text-muted">The latest 100 are shown. Password-link emails never show their text: the link is a secret, and it is deleted once the email is sent.</p>
          </div>
        </>
      )}
    </section>
  )
}

function OutboxRow({ item, open, onToggle, retrying, onRetry }: { item: OutboxEmailDTO; open: boolean; onToggle: () => void; retrying: boolean; onRetry: () => void }) {
  const status = STATUS_COPY[item.status]
  const canRetry = (item.status === 'FAILED' || item.status === 'SKIPPED') && item.kind !== 'PASSWORD_LINK' && item.body !== null
  return (
    <li className="flex flex-col gap-2 px-5 py-3 text-[13.5px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-medium">{item.subject}</span>
          <span className="text-[12px] text-muted">
            {KIND_LABEL[item.kind]} · to {item.to} · {fmtDateTime(item.createdAt)}
            {item.sentAt && ` · sent ${fmtDateTime(item.sentAt)}`}
            {item.attempts > 1 && ` · ${item.attempts} attempts`}
          </span>
          {item.note && <span className="text-[12px] text-muted">{item.note}</span>}
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={status.tone}>{status.label}</Badge>
          {canRetry && (
            <Button size="sm" variant="secondary" loading={retrying} onClick={onRetry}>
              Send again
            </Button>
          )}
          {item.body !== null && (
            <Button size="sm" variant="ghost" aria-expanded={open} icon={<ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />} onClick={onToggle}>
              {open ? 'Hide' : 'Read'}
            </Button>
          )}
        </div>
      </div>
      {open && item.body !== null && <pre className="border border-line bg-bg px-4 py-3 font-sans text-[13px] leading-relaxed whitespace-pre-wrap">{item.body}</pre>}
    </li>
  )
}
