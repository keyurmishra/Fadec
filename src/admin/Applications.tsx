import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { fmtDateTime } from '../account/format'
import { FormError, Select } from '../components/Field'
import { Badge, Card, EmptyState, Kicker, Skeleton, Tabs } from '../components/ui'
import { PROGRAMMES } from '../content'
import { APPLICATION_STATUSES, type ApplicationListDTO, type ApplicationStatus } from '../contracts/admissions'
import { authApi } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { STATUS_LABEL, STATUS_TONE } from './labels'
import { AnimatedHeading } from '../components/effects'

/*
  /admin/applications: every application sent from the public Apply page,
  newest first. The counts per status come from the server and cover every
  application, whatever the course filter.
*/
type Load = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; data: ApplicationListDTO }
type StatusFilter = 'ALL' | ApplicationStatus

export function AdminApplications() {
  useDocumentTitle('Applications · Academy admin')
  const [params, setParams] = useSearchParams()
  const status = (APPLICATION_STATUSES as string[]).includes(params.get('status') ?? '') ? (params.get('status') as ApplicationStatus) : 'ALL'
  const programme = params.get('programme') ?? ''
  const [list, setList] = useState<Load>({ status: 'loading' })

  useEffect(() => {
    let live = true
    const q = new URLSearchParams()
    if (status !== 'ALL') q.set('status', status)
    if (programme) q.set('programme', programme)
    authApi.get<ApplicationListDTO>(`/api/admin/applications?${q}`).then((res) => {
      if (live) setList(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      live = false
    }
  }, [status, programme])

  const update = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value && value !== 'ALL') next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )

  const counts = list.status === 'ready' ? list.data.counts : null
  const total = counts ? APPLICATION_STATUSES.reduce((sum, s) => sum + counts[s], 0) : undefined
  const tabs: { value: StatusFilter; label: string; count?: number }[] = [
    { value: 'ALL', label: 'All', count: total },
    ...APPLICATION_STATUSES.map((s) => ({ value: s as StatusFilter, label: STATUS_LABEL[s], count: counts?.[s] })),
  ]

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <Kicker>Academy admin</Kicker>
        <h1 className="font-display text-[34px] leading-tight"><AnimatedHeading text="Applications" /></h1>
        <p className="max-w-[64ch] text-[14px] text-muted">
          Applications sent from the website. Review each one, keep notes for the office, and create the student’s account once it is accepted. Where email is on,
          the applicant is emailed when you accept or reject, unless you untick it.
        </p>
      </div>

      <Card className="flex flex-col gap-4 p-5">
        <Tabs label="Status" tabs={tabs} value={status} onChange={(v) => update('status', v)} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Select label="Course" hideLabel value={programme} onChange={(e) => update('programme', e.target.value)} className="w-72">
            <option value="">Every course</option>
            {PROGRAMMES.map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.title}
              </option>
            ))}
          </Select>
          {list.status === 'ready' && <span className="text-[12.5px] text-muted">{list.data.items.length} shown</span>}
        </div>

        {list.status === 'loading' && <Skeleton className="h-48" />}
        {list.status === 'error' && <FormError>{list.error}</FormError>}
        {list.status === 'ready' && list.data.items.length === 0 && (
          <EmptyState title="No applications here" body={total ? 'Try another status or course.' : 'Applications sent from the website appear here.'} />
        )}
        {list.status === 'ready' && list.data.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-[11px] tracking-[0.12em] text-muted uppercase">
                  <th className="py-2 pr-3 font-semibold">Applicant</th>
                  <th className="py-2 pr-3 font-semibold">Course and intake</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 font-semibold">Submitted</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((a) => (
                  <tr key={a.id} className="border-b border-line align-top">
                    <td className="py-3 pr-3">
                      <Link to={`/admin/applications/${a.id}`} className="block font-medium underline-offset-2 hover:underline">
                        {a.name}
                      </Link>
                      <span className="block text-muted">{a.email}</span>
                      <span className="figures block font-mono text-[12px] text-muted">{a.ref}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="block">{a.programmeTitle}</span>
                      <span className="block text-muted">{a.cohortLabel}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="flex flex-col items-start gap-1">
                        <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                        {a.late && <span className="text-[12px] text-amber-ink">After the deadline</span>}
                        {a.possibleDuplicate && <span className="text-[12px] text-amber-ink">Possible duplicate</span>}
                        {a.accountUserId && <span className="text-[12px] text-muted">Account created</span>}
                      </span>
                    </td>
                    <td className="py-3 text-muted">{fmtDateTime(a.submittedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
