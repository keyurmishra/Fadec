import { useEffect, useState } from 'react'

import { fmtDateTime } from '../account/format'
import { FormError } from '../components/Field'
import { Badge, Card, Kicker, Skeleton } from '../components/ui'
import type { EventRegistrationsDTO, SubscribersDTO } from '../contracts/admissions'
import { authApi } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { fmtDay } from './labels'
import { AnimatedHeading } from '../components/effects'

/*
  /admin/sign-ups: who saved a place at each event on the public Events page,
  and who asked for the newsletter. Read-only: nothing is sent to them from
  FADEC yet.
*/
type Load<T> = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; data: T }

export function AdminSignUps() {
  useDocumentTitle('Sign-ups · Academy admin')
  const [events, setEvents] = useState<Load<EventRegistrationsDTO>>({ status: 'loading' })
  const [subs, setSubs] = useState<Load<SubscribersDTO>>({ status: 'loading' })

  useEffect(() => {
    authApi.get<EventRegistrationsDTO>('/api/admin/rsvps').then((r) => setEvents(r.ok ? { status: 'ready', data: r.data } : { status: 'error', error: r.error }))
    authApi.get<SubscribersDTO>('/api/admin/subscribers').then((r) => setSubs(r.ok ? { status: 'ready', data: r.data } : { status: 'error', error: r.error }))
  }, [])

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <Kicker>Academy admin</Kicker>
        <h1 className="font-display text-[34px] leading-tight"><AnimatedHeading text="Sign-ups" /></h1>
        <p className="max-w-[64ch] text-[14px] text-muted">
          Event places and newsletter sign-ups from the website. FADEC does not send emails yet, so joining links and newsletters go out from your own mailbox.
        </p>
      </div>

      <Card className="flex flex-col gap-4 p-5">
        <h2 className="font-display text-[22px] leading-tight">Event places</h2>
        {events.status === 'loading' && <Skeleton className="h-40" />}
        {events.status === 'error' && <FormError>{events.error}</FormError>}
        {events.status === 'ready' && (
          <ul className="flex flex-col divide-y divide-line border-y border-line">
            {events.data.events.map((ev) => (
              <li key={ev.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-[14px] font-medium">{ev.title}</span>
                  <span className="flex items-center gap-2 text-[12.5px] text-muted">
                    {fmtDay(ev.date)}, {ev.time}
                    {ev.past && <Badge>Past</Badge>}
                    <Badge tone={ev.registrations.length ? 'lime' : 'neutral'}>{ev.registrations.length} saved</Badge>
                  </span>
                </div>
                {ev.registrations.length > 0 && (
                  <table className="w-full border-collapse text-left text-[13px]">
                    <tbody>
                      {ev.registrations.map((r) => (
                        <tr key={r.id} className="border-t border-line">
                          <td className="py-1.5 pr-3">{r.name}</td>
                          <td className="py-1.5 pr-3 text-muted">{r.email}</td>
                          <td className="figures py-1.5 pr-3 font-mono text-[12px] text-muted">{r.ref}</td>
                          <td className="py-1.5 text-right text-[12px] text-muted">{fmtDateTime(r.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <h2 className="font-display text-[22px] leading-tight">Newsletter</h2>
        {subs.status === 'loading' && <Skeleton className="h-24" />}
        {subs.status === 'error' && <FormError>{subs.error}</FormError>}
        {subs.status === 'ready' && subs.data.items.length === 0 && <p className="text-[13px] text-muted">Nobody has signed up yet.</p>}
        {subs.status === 'ready' && subs.data.items.length > 0 && (
          <>
            <p className="text-[13px] text-muted">{subs.data.items.length} signed up.</p>
            <ul className="flex flex-col divide-y divide-line border-y border-line text-[13px]">
              {subs.data.items.map((s) => (
                <li key={s.email} className="flex justify-between gap-3 py-1.5">
                  <span>{s.email}</span>
                  <span className="text-[12px] text-muted">{fmtDateTime(s.createdAt)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  )
}
