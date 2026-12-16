import { AlertCircle, ArrowLeft, Check, ExternalLink, MapPin, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { Button } from './Button'
import { Input } from './Field'
import { useToast } from './Toast'
import { Badge, EmptyState, Skeleton } from './ui'
import { ATTENDANCE_STATUSES, type AttendanceStatus, type SessionRegisterDTO } from '../contracts/attendance'
import type { ApiClient } from '../lib/api-client'
import { ATTENDANCE_META, SESSION_KIND_LABEL, dateTime, dayHeading, registerBadge, timeRange } from '../lib/attendance-meta'
import { cx } from '../lib/cx'

/*
  One session's register, for the teacher (/teach/sessions/:id) and the office
  (/admin/sessions/:id). The server says whether the viewer may save it now and
  why not; this screen never works that out from the browser clock. The office
  must give a reason, which is kept with each correction.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: SessionRegisterDTO } | { status: 'error'; error: string; code: number }
type Draft = Record<string, { status: AttendanceStatus | null; note: string }>

const draftOf = (data: SessionRegisterDTO): Draft => Object.fromEntries(data.entries.map((e) => [e.studentId, { status: e.status, note: e.note }]))

export function RegisterEditor({ api, base, backTo, backLabel, office }: { api: ApiClient; base: string; backTo: string; backLabel: string; office?: boolean }) {
  const toast = useToast()
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [draft, setDraft] = useState<Draft>({})
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    api.get<SessionRegisterDTO>(base).then((res) => {
      if (cancelled) return
      if (!res.ok) return setState({ status: 'error', error: res.error, code: res.status })
      setState({ status: 'ready', data: res.data })
      setDraft(draftOf(res.data))
    })
    return () => {
      cancelled = true
    }
  }, [api, base, reload])

  if (state.status === 'loading') {
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading register">
        <Skeleton className="h-24" />
        <Skeleton className="h-80" />
      </div>
    )
  }

  const back = (
    <Link to={backTo} className="inline-flex w-fit items-center gap-2 text-[13px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
      <ArrowLeft className="size-4" aria-hidden />
      {backLabel}
    </Link>
  )

  if (state.status === 'error') {
    return (
      <section className="flex flex-col gap-6">
        {back}
        {state.code === 404 ? (
          <EmptyState title="That session could not be found" body="It may be on a course that is not yours, or the link may be old." />
        ) : (
          <div role="alert" className="flex flex-col items-start gap-3 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
            <span>{state.error}</span>
            <Button variant="secondary" size="sm" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}
      </section>
    )
  }

  const { session, entries, canEdit, lockedReason, corrections } = state.data
  const badge = registerBadge(session)
  const listed = entries.filter((e) => e.activeEnrolment || e.status)
  const unmarked = listed.filter((e) => e.activeEnrolment && !draft[e.studentId]?.status).length

  const set = (studentId: string, patch: Partial<Draft[string]>) => setDraft((d) => ({ ...d, [studentId]: { ...d[studentId], ...patch } }))

  async function save() {
    setError('')
    setFieldErrors({})
    const marks = listed
      .filter((e) => draft[e.studentId]?.status)
      .map((e) => ({ studentId: e.studentId, status: draft[e.studentId].status!, note: draft[e.studentId].note }))
    setBusy(true)
    const res = await api.put<SessionRegisterDTO>(`${base}/register`, office ? { marks, reason } : { marks })
    setBusy(false)
    if (!res.ok) {
      const fe = res.fieldErrors
      // Field errors show beside their field; the banner carries the rest.
      setError(fe ? (fe.marks ?? (Object.keys(fe).some((k) => k.startsWith('marks.')) ? 'Check the highlighted marks.' : '')) : res.error)
      setFieldErrors(res.fieldErrors ?? {})
      return
    }
    setState({ status: 'ready', data: res.data })
    setDraft(draftOf(res.data))
    setReason('')
    toast('Register saved')
  }

  return (
    <section className="flex flex-col gap-6">
      {back}
      <header className="flex flex-col gap-3 border-b border-line pb-5">
        <p className="text-[11px] font-semibold tracking-[0.16em] text-amber-ink uppercase">
          {session.courseTitle} · {SESSION_KIND_LABEL[session.kind]}
        </p>
        <h1 className="font-display text-[30px] leading-[1.08]">{session.title}</h1>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-muted">
          <span>
            {dayHeading(session.startsAt)}, {timeRange(session)}
          </span>
          {session.location && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden />
              {session.location}
            </span>
          )}
          {session.meetingUrl && (
            <a href={session.meetingUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 underline underline-offset-4">
              Meeting link
              <ExternalLink className="size-3" aria-hidden />
            </a>
          )}
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </p>
        {session.status === 'CANCELLED' && session.cancelNote && <p className="text-[13.5px] text-muted">Cancelled: {session.cancelNote}</p>}
        {canEdit && !office && (
          <p className="text-[12.5px] text-muted">You can change this register until {dateTime(session.teacherEditableUntil)}. After that the academy office corrects it.</p>
        )}
      </header>

      {lockedReason && (
        <p className="flex items-start gap-2.5 border border-line bg-surface-2 px-4 py-3 text-[13.5px] text-muted">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {lockedReason}
        </p>
      )}

      {listed.length === 0 ? (
        <EmptyState title="Nobody on this register" body="No students are enrolled on this course." />
      ) : (
        <div className="border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
            <h2 className="text-[13.5px] font-medium">
              Register · {listed.length} student{listed.length === 1 ? '' : 's'}
            </h2>
            {canEdit && (
              <Button
                size="sm"
                variant="secondary"
                icon={<Check className="size-3.5" aria-hidden />}
                onClick={() => setDraft((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, { ...v, status: v.status ?? 'PRESENT' }])))}
              >
                Mark the rest present
              </Button>
            )}
          </div>
          <ul className="flex flex-col divide-y divide-line">
            {listed.map((e) => {
              const d = draft[e.studentId] ?? { status: null, note: '' }
              const rowError = fieldErrors[`marks.${e.studentId}`]
              return (
                <li key={e.studentId} className="flex flex-col gap-2 px-5 py-3 md:flex-row md:items-center md:gap-4">
                  <span className="flex min-w-[200px] flex-col">
                    <span className="font-medium">{e.name}</span>
                    <span className="figures text-[12px] text-muted">
                      {e.studentNo ?? 'No student number'}
                      {!e.activeEnrolment && ' · No longer on this course'}
                    </span>
                  </span>
                  {canEdit && (e.activeEnrolment || e.status) ? (
                    <fieldset className="flex flex-wrap gap-1.5">
                      <legend className="sr-only">Attendance for {e.name}</legend>
                      {ATTENDANCE_STATUSES.map((s) => (
                        <label
                          key={s}
                          className={cx(
                            'cursor-pointer rounded-[2px] border px-3 py-1.5 text-[12.5px] transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-amber-deep',
                            d.status === s ? 'border-fg bg-fg text-surface' : 'border-line-strong bg-surface hover:bg-surface-2',
                          )}
                        >
                          <input type="radio" className="sr-only" name={`att-${e.studentId}`} value={s} checked={d.status === s} onChange={() => set(e.studentId, { status: s })} />
                          {ATTENDANCE_META[s].label}
                        </label>
                      ))}
                    </fieldset>
                  ) : (
                    <span>{d.status ? <Badge tone={ATTENDANCE_META[d.status].tone}>{ATTENDANCE_META[d.status].label}</Badge> : <span className="text-[12.5px] text-faint">No mark</span>}</span>
                  )}
                  {canEdit ? (
                    <Input
                      label={`Note for ${e.name}`}
                      hideLabel
                      placeholder="Note (optional)"
                      value={d.note}
                      maxLength={300}
                      onChange={(ev) => set(e.studentId, { note: ev.target.value })}
                      className="md:ml-auto md:w-64"
                      error={rowError}
                    />
                  ) : (
                    d.note && <span className="text-[12.5px] text-muted md:ml-auto">{d.note}</span>
                  )}
                  {e.markedBy && <span className="text-[11.5px] text-faint md:w-40 md:text-right">by {e.markedBy}</span>}
                </li>
              )
            })}
          </ul>
          {canEdit && (
            <div className="flex flex-col gap-3 border-t border-line px-5 py-4">
              {office && (
                <Input
                  label="Reason for the correction"
                  hint="Kept with every mark you change, and in the audit log."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  error={fieldErrors.reason}
                />
              )}
              {error && (
                <p role="alert" className="flex items-center gap-1.5 text-[13px] text-danger">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden />
                  {error}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-end gap-3">
                {unmarked > 0 && (
                  <span className="text-[12.5px] text-muted">
                    {unmarked} student{unmarked === 1 ? '' : 's'} not marked yet
                  </span>
                )}
                <Button loading={busy} disabled={unmarked > 0} onClick={save}>
                  {session.registerTakenAt ? 'Save changes' : 'Save register'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {corrections.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">Corrections</h2>
          <ul className="flex flex-col divide-y divide-line border border-line bg-surface text-[13px]">
            {corrections.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                <span className="font-medium">{c.studentName}</span>
                <span className="text-muted">
                  {ATTENDANCE_META[c.previousStatus].label} → {ATTENDANCE_META[c.newStatus].label}
                </span>
                <span className="text-muted">
                  by {c.by}, {dateTime(c.at)}
                </span>
                {c.reason && <span className="w-full text-[12.5px] text-muted">Reason: {c.reason}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
