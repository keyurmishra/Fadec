import { Megaphone, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { ComposeModal, ManagedList, ReaderCard, ReadersModal, WithdrawModal } from '../../components/Announcements'
import { Button } from '../../components/Button'
import { useToast } from '../../components/Toast'
import { EmptyState, Skeleton } from '../../components/ui'
import type { ManagedAnnouncementDTO, ReaderAnnouncementDTO, TeacherAnnouncementsDTO } from '../../contracts/announcements'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader } from '../components/ui'

/*
  /teach/announcements: posts to the teacher's own courses (drafts, published,
  withdrawn, with who has read them), and notices from the academy office.
  Publishing also emails the students, once, unless they turned these emails off. Later edits are not emailed.
*/
const BASE = '/api/teacher/announcements'
type Load = { status: 'loading' } | { status: 'ready'; data: TeacherAnnouncementsDTO } | { status: 'error'; error: string }

export function TeacherAnnouncements() {
  useDocumentTitle('Announcements · Teaching studio')
  const toast = useToast()
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [composing, setComposing] = useState<ManagedAnnouncementDTO | 'new' | null>(null)
  const [readers, setReaders] = useState<ManagedAnnouncementDTO | null>(null)
  const [withdrawing, setWithdrawing] = useState<ManagedAnnouncementDTO | null>(null)

  useEffect(() => {
    let cancelled = false
    teacherApi.get<TeacherAnnouncementsDTO>(BASE).then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  const data = state.status === 'ready' ? state.data : null
  const postable = data?.courses.filter((c) => !c.archived) ?? []

  async function markRead(id: string) {
    const res = await teacherApi.post<ReaderAnnouncementDTO>(`${BASE}/${id}/read`, {})
    if (res.ok && data) {
      const fromOffice = data.fromOffice.map((a) => (a.id === id ? res.data : a))
      setState({ status: 'ready', data: { ...data, fromOffice, unreadFromOffice: fromOffice.filter((a) => !a.readAt).length } })
    }
  }

  return (
    <section className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Teaching"
        title="Announcements"
        description="Tell your students about a moved class, a new lecture or a deadline. They see it in the student portal. Nothing is emailed yet."
        actions={
          <Button icon={<Megaphone className="size-4" aria-hidden />} disabled={!postable.length} onClick={() => setComposing('new')}>
            New announcement
          </Button>
        }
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
        <>
          <div className="flex flex-col gap-3">
            <h2 className="font-display text-[22px]">Your posts</h2>
            <ManagedList
              items={data.mine}
              onEdit={(a) => setComposing(a)}
              onReaders={setReaders}
              onWithdraw={setWithdrawing}
              empty={<EmptyState title="Nothing posted yet" body={postable.length ? 'Write to one or more of your published courses. Save it as a draft first if you want to finish it later.' : 'You have no published courses to post to.'} />}
            />
          </div>

          <div className="flex flex-col gap-3">
            <h2 className="font-display text-[22px]">
              From the academy office
              {data.unreadFromOffice > 0 && <span className="figures ml-2 text-[15px] text-amber-ink">{data.unreadFromOffice} new</span>}
            </h2>
            {data.fromOffice.length ? (
              <div className="flex flex-col gap-3">
                {data.fromOffice.map((a) => (
                  <ReaderCard key={a.id} item={a} onOpen={markRead} />
                ))}
              </div>
            ) : (
              <EmptyState title="No notices from the office" body="Academy notices for teachers, and office posts on your courses, appear here." />
            )}
          </div>
        </>
      )}

      {composing && data && (
        <ComposeModal
          api={teacherApi}
          base={BASE}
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
      {readers && <ReadersModal api={teacherApi} base={BASE} item={readers} onClose={() => setReaders(null)} />}
      {withdrawing && (
        <WithdrawModal
          api={teacherApi}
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
