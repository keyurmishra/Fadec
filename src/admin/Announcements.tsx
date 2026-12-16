import { Megaphone, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { ComposeModal, ManagedList, ReadersModal, WithdrawModal } from '../components/Announcements'
import { Button } from '../components/Button'
import { useToast } from '../components/Toast'
import { EmptyState, Segmented, Skeleton } from '../components/ui'
import type { AdminAnnouncementsDTO, ManagedAnnouncementDTO } from '../contracts/announcements'
import { authApi } from '../lib/auth-api'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { AnimatedHeading } from '../components/effects'

/*
  /admin/announcements: academy notices from the office, its posts on
  particular courses, and every teacher's post. The office edits its own
  posts and can withdraw anyone's; each publication and withdrawal is in the
  audit log.
*/
const BASE = '/api/admin/announcements'
type Load = { status: 'loading' } | { status: 'ready'; data: AdminAnnouncementsDTO } | { status: 'error'; error: string }
type Filter = 'ALL' | 'OFFICE' | 'TEACHERS'

export function AdminAnnouncements() {
  useDocumentTitle('Announcements · Academy admin')
  const toast = useToast()
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [filter, setFilter] = useState<Filter>('ALL')
  const [composing, setComposing] = useState<ManagedAnnouncementDTO | 'new' | null>(null)
  const [readers, setReaders] = useState<ManagedAnnouncementDTO | null>(null)
  const [withdrawing, setWithdrawing] = useState<ManagedAnnouncementDTO | null>(null)

  useEffect(() => {
    let cancelled = false
    authApi.get<AdminAnnouncementsDTO>(BASE).then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  const data = state.status === 'ready' ? state.data : null
  const items = (data?.items ?? []).filter((a) => filter === 'ALL' || (filter === 'OFFICE' ? a.author.role === 'ADMIN' : a.author.role === 'TEACHER'))

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-[32px] leading-tight"><AnimatedHeading text="Announcements" /></h1>
          <p className="max-w-[640px] text-[14px] text-muted">
            Academy notices reach every student on a published course and, if you choose, every teacher. Teachers post to their own courses. Readers see them in the portal, and are emailed once when a post is published, unless they turned these emails off.
          </p>
        </div>
        <Button icon={<Megaphone className="size-4" aria-hidden />} onClick={() => setComposing('new')} disabled={!data}>
          New announcement
        </Button>
      </div>

      <Segmented
        label="Show"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'ALL', label: 'Everything' },
          { value: 'OFFICE', label: 'From the office' },
          { value: 'TEACHERS', label: 'From teachers' },
        ]}
      />

      {state.status === 'loading' && (
        <div className="flex flex-col gap-3" role="status" aria-label="Loading announcements">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      )}
      {state.status === 'error' && (
        <div role="alert" className="flex flex-col items-start gap-3 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          {state.error}
          <Button size="sm" variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {data && (
        <ManagedList
          items={items}
          onEdit={(a) => setComposing(a)}
          onReaders={setReaders}
          onWithdraw={setWithdrawing}
          empty={<EmptyState title="No announcements here" body="Post an academy notice, or a notice to particular courses." />}
        />
      )}

      {composing && data && (
        <ComposeModal
          api={authApi}
          base={BASE}
          office
          courses={data.courses}
          existing={composing === 'new' ? null : composing}
          onClose={() => setComposing(null)}
          onSaved={(saved, published) => {
            setComposing(null)
            toast(published ? 'Announcement published' : saved.status === 'DRAFT' ? 'Draft saved' : 'Changes saved')
            setReload((n) => n + 1)
          }}
        />
      )}
      {readers && <ReadersModal api={authApi} base={BASE} item={readers} onClose={() => setReaders(null)} />}
      {withdrawing && (
        <WithdrawModal
          api={authApi}
          base={BASE}
          item={withdrawing}
          onClose={() => setWithdrawing(null)}
          onDone={() => {
            setWithdrawing(null)
            toast(withdrawing.status === 'DRAFT' ? 'Draft discarded' : 'Announcement withdrawn')
            setReload((n) => n + 1)
          }}
        />
      )}
    </section>
  )
}
