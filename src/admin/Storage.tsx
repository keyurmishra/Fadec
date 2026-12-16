import { RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '../components/Button'
import { Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { EmptyState, Skeleton } from '../components/ui'
import type { PurgeResultDTO, StorageSummaryDTO } from '../contracts/files'
import { authApi } from '../lib/auth-api'
import { formatBytes } from '../lib/upload'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { AnimatedFigure, AnimatedHeading } from '../components/effects'

/*
  /admin/storage: what uploaded files take up, by course, from the stored byte
  counts, and the removed files waiting to be purged. Purging deletes the
  bytes of files removed at least 30 days ago and is written to the audit log.
*/
type Summary = StorageSummaryDTO & { configured: boolean }
type Load = { status: 'loading' } | { status: 'ready'; data: Summary } | { status: 'error'; error: string }

const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export function AdminStorage() {
  useDocumentTitle('Storage · Academy admin')
  const toast = useToast()
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    authApi.get<Summary>('/api/admin/storage').then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      cancelled = true
    }
  }, [reload])

  const data = state.status === 'ready' ? state.data : null
  const now = Date.now()
  const due = data?.removed.filter((r) => Date.parse(r.purgeableFrom) <= now) ?? []

  async function purge() {
    setBusy(true)
    setError('')
    const res = await authApi.post<PurgeResultDTO>('/api/admin/storage/purge', {})
    setBusy(false)
    if (!res.ok) return setError(res.error)
    setConfirming(false)
    toast(res.data.purged ? `${res.data.purged} file${res.data.purged === 1 ? '' : 's'} purged (${formatBytes(res.data.bytes)})` : 'Nothing was due to purge')
    setReload((n) => n + 1)
  }

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="font-display text-[32px] leading-tight"><AnimatedHeading text="Storage" /></h1>
        <p className="max-w-[680px] text-[14px] text-muted">
          Files teachers add to lectures and students hand in with assignments. Each file can be up to {data ? data.limitBytesPerFile / 1024 / 1024 : 25} MB. Files are private: they are only served to people who may open them.
        </p>
      </div>

      {state.status === 'loading' && (
        <div className="flex flex-col gap-3" role="status" aria-label="Loading storage">
          <Skeleton className="h-24" />
          <Skeleton className="h-40" />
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

      {data && !data.configured && (
        <p role="status" className="border border-[rgb(176_118_28/0.35)] bg-amber-soft px-4 py-3 text-[13.5px]">
          No storage bucket is connected to this environment, so uploads and downloads answer “not set up yet”. The figures below come from the database.
        </p>
      )}

      {data && (
        <>
          <dl className="grid grid-cols-2 border border-line bg-surface md:grid-cols-4">
            {[
              { label: 'Stored', value: formatBytes(data.totals.bytes), sub: `${data.totals.files} file${data.totals.files === 1 ? '' : 's'}` },
              { label: 'Lecture files', value: formatBytes(data.totals.lectureBytes), sub: 'added by teachers' },
              { label: 'Hand-ins', value: formatBytes(data.totals.submissionBytes), sub: 'attached by students' },
              { label: 'Waiting to purge', value: String(data.removed.length), sub: `${due.length} past ${data.purgeAfterDays} days` },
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
          <p className="text-[12.5px] text-muted">Totals include removed files until they are purged. Figures are the stored sizes, not an estimate of the provider’s bill.</p>

          <div className="flex flex-col gap-3">
            <h2 className="font-display text-[22px]">By course</h2>
            {data.courses.length ? (
              <table className="w-full border border-line bg-surface text-[13.5px]">
                <thead>
                  <tr className="border-b border-line text-left text-[11px] font-semibold tracking-[0.12em] text-muted uppercase">
                    <th className="px-5 py-2.5 font-semibold">Course</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Files</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Lecture files</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Hand-ins</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.courses.map((c) => (
                    <tr key={c.courseId}>
                      <td className="px-5 py-2.5">{c.title}</td>
                      <td className="figures px-5 py-2.5 text-right">{c.files}</td>
                      <td className="figures px-5 py-2.5 text-right">{formatBytes(c.lectureBytes)}</td>
                      <td className="figures px-5 py-2.5 text-right">{formatBytes(c.submissionBytes)}</td>
                      <td className="figures px-5 py-2.5 text-right font-medium">{formatBytes(c.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <EmptyState title="No files yet" body="Files appear here once teachers add them to lectures or students hand them in." />
            )}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-1">
                <h2 className="font-display text-[22px]">Removed files</h2>
                <p className="text-[13px] text-muted">Nobody can open these any more. Their bytes are kept for {data.purgeAfterDays} days after removal, then can be purged.</p>
              </div>
              <Button variant="secondary" icon={<Trash2 className="size-4" aria-hidden />} disabled={!due.length || !data.configured} onClick={() => setConfirming(true)}>
                Purge {due.length || ''} file{due.length === 1 ? '' : 's'}
              </Button>
            </div>
            {data.removed.length ? (
              <ul className="flex flex-col divide-y divide-line border border-line bg-surface">
                {data.removed.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[13.5px]">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{r.name}</span>
                      <span className="text-[12px] text-muted">
                        {r.courseTitle} · {r.purpose === 'LESSON_RESOURCE' ? 'lecture file' : 'hand-in draft'} · removed {when(r.removedAt)}
                      </span>
                    </span>
                    <span className="figures text-[12.5px] text-muted">
                      {formatBytes(r.sizeBytes)} · {Date.parse(r.purgeableFrom) <= now ? 'can be purged' : `purgeable from ${when(r.purgeableFrom)}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13.5px] text-muted">No removed files are waiting.</p>
            )}
          </div>
        </>
      )}

      {confirming && (
        <Modal
          open
          onClose={() => setConfirming(false)}
          title={`Purge ${due.length} removed file${due.length === 1 ? '' : 's'}?`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Keep them
              </Button>
              <Button variant="danger" loading={busy} onClick={purge}>
                Purge
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3 text-[14px] text-muted">
            <p>Their bytes are deleted from storage and cannot be recovered. The records stay, so history still names each file. This is written to the audit log.</p>
            {error && <p className="text-danger">{error}</p>}
          </div>
        </Modal>
      )}
    </section>
  )
}
