import { RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { ReaderCard } from '../../components/Announcements'
import { Button } from '../../components/Button'
import { EmptyState, Skeleton } from '../../components/ui'
import type { ReaderAnnouncementDTO, StudentAnnouncementsDTO } from '../../contracts/announcements'
import { studentApi } from '../../lib/student-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { useUnread } from '../components/StudentShell'
import { AnimatedHeading } from '../../components/effects'

/*
  /learn/announcements: academy notices and posts from the student's
  courses, pinned first. Opening one records that it was read.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: StudentAnnouncementsDTO } | { status: 'error'; error: string }

export function StudentAnnouncements() {
  useDocumentTitle('Announcements · Student portal')
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const { refresh } = useUnread()

  useEffect(() => {
    let cancelled = false
    studentApi.get<StudentAnnouncementsDTO>('/api/student/announcements').then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  const data = state.status === 'ready' ? state.data : null

  async function markRead(id: string) {
    const res = await studentApi.post<ReaderAnnouncementDTO>(`/api/student/announcements/${id}/read`, {})
    if (res.ok && data) {
      const items = data.items.map((a) => (a.id === id ? res.data : a))
      setState({ status: 'ready', data: { items, unread: items.filter((a) => !a.readAt).length } })
      refresh()
    }
  }

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="font-display text-[32px] leading-tight"><AnimatedHeading text="Announcements" /></h1>
        <p className="text-[14px] text-muted">
          From the academy office and your teachers.
          {data && data.unread > 0 && <span className="figures ml-1 text-amber-ink">{data.unread} new.</span>}
        </p>
      </div>
      {state.status === 'loading' && (
        <div className="flex flex-col gap-3" role="status" aria-label="Loading announcements">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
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
      {data && data.items.length === 0 && <EmptyState title="No announcements yet" body="Notices from the academy and your courses will appear here." />}
      {data && data.items.length > 0 && (
        <div className="flex flex-col gap-3">
          {data.items.map((a) => (
            <ReaderCard key={a.id} item={a} onOpen={markRead} />
          ))}
        </div>
      )}
    </section>
  )
}
