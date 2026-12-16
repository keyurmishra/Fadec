import { ChevronDown, Pin } from 'lucide-react'
import { Fragment, useEffect, useState, type ReactNode } from 'react'

import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  PIN_DAYS,
  type AnnouncementDetailDTO,
  type AnnouncementScope,
  type ManagedAnnouncementDTO,
  type ReaderAnnouncementDTO,
} from '../contracts/announcements'
import type { ApiClient } from '../lib/api-client'
import { cx } from '../lib/cx'
import { Button } from './Button'
import { Checkbox, Input, Textarea } from './Field'
import { Modal } from './Modal'
import { Badge, type Tone } from './ui'

/*
  Announcement pieces shared by the teaching studio, the office and the
  student portal: the body (plain text, links made clickable), the reader's
  card, the author's list, the compose form and the readers view. Every
  figure on them (audience, read count, pinned) comes from the server.
*/

export const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

const LINK = /(https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?])/g

/** Plain text with blank-line paragraphs, and http(s) links made clickable. Nothing else is interpreted. */
export function AnnouncementBody({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cx('flex flex-col gap-3 text-[14.5px] leading-relaxed whitespace-pre-line', className)}>
      {text.split(/\n{2,}/).map((para, i) => (
        <p key={i}>
          {para.split(LINK).map((part, j) =>
            j % 2 === 1 ? (
              <a key={j} href={part} target="_blank" rel="noreferrer noopener" className="break-all underline underline-offset-4 hover:text-amber-deep">
                {part}
              </a>
            ) : (
              <Fragment key={j}>{part}</Fragment>
            ),
          )}
        </p>
      ))}
    </div>
  )
}

const STATUS: Record<ManagedAnnouncementDTO['status'], { label: string; tone: Tone }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  PUBLISHED: { label: 'Published', tone: 'lime' },
  WITHDRAWN: { label: 'Withdrawn', tone: 'danger' },
}

export const audienceLabel = (a: { scope: AnnouncementScope; courses: { title: string }[]; includesTeachers?: boolean }) =>
  a.scope === 'ACADEMY'
    ? a.includesTeachers === undefined
      ? 'Academy notice'
      : a.includesTeachers
        ? 'Academy notice · students and teachers'
        : 'Academy notice · all students'
    : a.courses.map((c) => c.title).join(', ')

/* ------------------------------ reader ----------------------------------- */

/**
 * One announcement as a reader sees it. Opening an unread one tells the
 * server it was read; the card shows "New" until then.
 */
export function ReaderCard({ item, onOpen, defaultOpen = false }: { item: ReaderAnnouncementDTO; onOpen: (id: string) => void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const unread = !item.readAt
  function toggle() {
    const next = !open
    setOpen(next)
    if (next && unread) onOpen(item.id)
  }
  return (
    <article className={cx('border bg-surface', unread ? 'border-[rgb(176_118_28/0.45)]' : 'border-line')}>
      <button type="button" aria-expanded={open} onClick={toggle} className="flex w-full items-start gap-3 px-5 py-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-deep">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            {item.pinned && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-[0.12em] text-amber-ink uppercase">
                <Pin className="size-3" aria-hidden />
                Pinned
              </span>
            )}
            {unread && <Badge tone="amber">New</Badge>}
            <span className="font-display text-[19px] leading-snug">{item.title}</span>
          </span>
          <span className="text-[12.5px] text-muted">
            {item.authorName} · {audienceLabel(item)} · {when(item.publishedAt)}
            {item.editedAt && ' · edited'}
          </span>
          {!open && <span className="line-clamp-2 text-[13.5px] text-muted">{item.body}</span>}
        </span>
        <ChevronDown className={cx('mt-1.5 size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="border-t border-line px-5 py-4">
          <AnnouncementBody text={item.body} />
          {item.editedAt && <p className="mt-3 text-[12px] text-muted">Edited {when(item.editedAt)}.</p>}
        </div>
      )}
    </article>
  )
}

/* ------------------------------ author ----------------------------------- */

export function ManagedList({
  items,
  onEdit,
  onReaders,
  onWithdraw,
  empty,
}: {
  items: ManagedAnnouncementDTO[]
  onEdit: (a: ManagedAnnouncementDTO) => void
  onReaders: (a: ManagedAnnouncementDTO) => void
  onWithdraw: (a: ManagedAnnouncementDTO) => void
  empty: ReactNode
}) {
  if (!items.length) return <>{empty}</>
  return (
    <ul className="flex flex-col divide-y divide-line border border-line bg-surface">
      {items.map((a) => {
        const status = STATUS[a.status]
        return (
          <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
            <span className="flex min-w-[240px] flex-1 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone={status.tone}>{status.label}</Badge>
                {a.pinned && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-[0.12em] text-amber-ink uppercase">
                    <Pin className="size-3" aria-hidden />
                    Pinned
                  </span>
                )}
                <span className={cx('font-medium', a.status === 'WITHDRAWN' && 'text-muted line-through')}>{a.title}</span>
              </span>
              <span className="text-[12.5px] text-muted">
                {audienceLabel(a)} · {a.author.name} ·{' '}
                {a.status === 'DRAFT' ? `saved ${when(a.updatedAt)}` : a.status === 'WITHDRAWN' ? `withdrawn ${when(a.withdrawnAt!)}` : `published ${when(a.publishedAt!)}`}
                {a.editedAt && a.status !== 'DRAFT' && ' · edited'}
              </span>
            </span>
            {a.status === 'PUBLISHED' && (
              <button type="button" onClick={() => onReaders(a)} className="figures text-[13px] underline decoration-line underline-offset-4 hover:decoration-amber">
                Read by {a.readCount} of {a.audienceCount}
              </button>
            )}
            <span className="flex gap-2">
              {a.status === 'WITHDRAWN' && (
                <Button size="sm" variant="ghost" onClick={() => onReaders(a)}>
                  View
                </Button>
              )}
              {a.canEdit && (
                <Button size="sm" variant={a.status === 'DRAFT' ? 'primary' : 'secondary'} onClick={() => onEdit(a)}>
                  {a.status === 'DRAFT' ? 'Edit draft' : 'Edit'}
                </Button>
              )}
              {a.canWithdraw && (
                <Button size="sm" variant="ghost" onClick={() => onWithdraw(a)}>
                  {a.status === 'DRAFT' ? 'Discard' : 'Withdraw'}
                </Button>
              )}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

type CourseOption = { id: string; title: string; archived: boolean }

/** Write or change an announcement. The office also chooses academy notices. */
export function ComposeModal({
  api,
  base,
  courses,
  office = false,
  existing,
  onClose,
  onSaved,
}: {
  api: ApiClient
  base: string
  courses: CourseOption[]
  office?: boolean
  existing: ManagedAnnouncementDTO | null
  onClose: () => void
  onSaved: (a: AnnouncementDetailDTO, published: boolean) => void
}) {
  const draft = !existing || existing.status === 'DRAFT'
  const [scope, setScope] = useState<AnnouncementScope>(existing?.scope ?? 'COURSE')
  const [title, setTitle] = useState(existing?.title ?? '')
  const [body, setBody] = useState(existing?.body ?? '')
  const [courseIds, setCourseIds] = useState<string[]>(existing?.courses.map((c) => c.id) ?? (courses.filter((c) => !c.archived).length === 1 ? [courses.find((c) => !c.archived)!.id] : []))
  const [includeTeachers, setIncludeTeachers] = useState(existing?.includesTeachers ?? false)
  const [pinned, setPinned] = useState(existing ? (existing.status === 'DRAFT' ? existing.pinRequested : existing.pinned) : false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState<'draft' | 'publish' | null>(null)
  const open = courses.filter((c) => !c.archived)

  async function submit(publish: boolean) {
    setBusy(publish ? 'publish' : 'draft')
    setErrors({})
    setFormError('')
    const payload: Record<string, unknown> = { title, body, pinned, publish }
    if (draft) {
      payload.scope = scope
      payload.courseIds = scope === 'COURSE' ? courseIds : []
      payload.includeTeachers = scope === 'ACADEMY' && includeTeachers
    }
    const res = existing ? await api.patch<AnnouncementDetailDTO>(`${base}/${existing.id}`, payload) : await api.post<AnnouncementDetailDTO>(base, payload)
    setBusy(null)
    if (!res.ok) {
      setErrors(res.fieldErrors ?? {})
      if (!res.fieldErrors) setFormError(res.error)
      return
    }
    onSaved(res.data, publish)
  }

  const toggleCourse = (id: string) => setCourseIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  return (
    <Modal
      open
      onClose={onClose}
      title={existing ? (draft ? 'Edit draft' : 'Edit announcement') : 'New announcement'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          {draft ? (
            <>
              <Button variant="secondary" loading={busy === 'draft'} disabled={!!busy} onClick={() => submit(false)}>
                Save draft
              </Button>
              <Button loading={busy === 'publish'} disabled={!!busy} onClick={() => submit(true)}>
                Publish now
              </Button>
            </>
          ) : (
            <Button loading={busy === 'draft'} disabled={!!busy} onClick={() => submit(false)}>
              Save changes
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {office && draft && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">Goes to</legend>
            <div className="flex flex-wrap gap-2">
              {(['ACADEMY', 'COURSE'] as const).map((s) => (
                <label key={s} className={cx('inline-flex h-10 cursor-pointer items-center gap-2 border px-3 text-[13.5px]', scope === s ? 'border-navy bg-[rgb(15_33_55/0.05)]' : 'border-line')}>
                  <input type="radio" name="scope" className="accent-[#0f2137]" checked={scope === s} onChange={() => setScope(s)} />
                  {s === 'ACADEMY' ? 'The whole academy' : 'Particular courses'}
                </label>
              ))}
            </div>
            {errors.scope && <p className="text-[12.5px] text-danger">{errors.scope}</p>}
          </fieldset>
        )}
        {scope === 'COURSE' &&
          (draft ? (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-[13px] font-medium">Courses</legend>
              {open.map((c) => (
                <Checkbox key={c.id} label={c.title} checked={courseIds.includes(c.id)} onChange={() => toggleCourse(c.id)} />
              ))}
              <p className="text-[12.5px] text-muted">Students actively enrolled on these courses see it. Only published courses can receive announcements.</p>
              {errors.courseIds && <p className="text-[12.5px] text-danger">{errors.courseIds}</p>}
            </fieldset>
          ) : (
            <p className="text-[13.5px] text-muted">Goes to {existing!.courses.map((c) => c.title).join(', ')}. The courses cannot change after publishing.</p>
          ))}
        {scope === 'ACADEMY' &&
          (draft ? (
            <Checkbox label="Teachers receive it too" checked={includeTeachers} onChange={(e) => setIncludeTeachers(e.target.checked)} error={errors.includeTeachers} />
          ) : (
            <p className="text-[13.5px] text-muted">{audienceLabel(existing!)}.</p>
          ))}
        <Input label="Title" value={title} maxLength={ANNOUNCEMENT_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} error={errors.title} placeholder="Ground school moves to Room 4" />
        <Textarea
          label="Announcement"
          value={body}
          maxLength={ANNOUNCEMENT_BODY_MAX}
          onChange={(e) => setBody(e.target.value)}
          error={errors.body}
          hint={`Plain text. Leave a blank line between paragraphs. Links starting with https:// become clickable. ${body.length.toLocaleString('en-GB')} of ${ANNOUNCEMENT_BODY_MAX.toLocaleString('en-GB')} characters.`}
        />
        <Checkbox label={`Pin to the top for ${PIN_DAYS} days`} checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        {!draft && <p className="text-[12.5px] text-muted">Readers see that it was edited. The earlier version is kept on record.</p>}
        {formError && (
          <p role="alert" className="text-[13px] text-danger">
            {formError}
          </p>
        )}
      </div>
    </Modal>
  )
}

/** Who it went to and who has opened it, plus earlier versions. */
export function ReadersModal({ api, base, item, onClose }: { api: ApiClient; base: string; item: ManagedAnnouncementDTO; onClose: () => void }) {
  const [detail, setDetail] = useState<AnnouncementDetailDTO | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    api.get<AnnouncementDetailDTO>(`${base}/${item.id}`).then((res) => {
      if (!cancelled) res.ok ? setDetail(res.data) : setError(res.error)
    })
    return () => {
      cancelled = true
    }
  }, [api, base, item.id])
  const unread = detail?.readers.filter((r) => !r.readAt) ?? []
  const read = detail?.readers.filter((r) => r.readAt) ?? []
  return (
    <Modal open onClose={onClose} title={item.title} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-5">
        <p className="text-[13px] text-muted">
          {audienceLabel(item)} · {item.author.name}
        </p>
        <AnnouncementBody text={item.body} className="border-l-2 border-line pl-4 text-[14px]" />
        {error && <p className="text-[13px] text-danger">{error}</p>}
        {detail && detail.status === 'PUBLISHED' && (
          <div className="flex flex-col gap-3">
            <p className="text-[13.5px]">
              <span className="figures font-medium">
                Read by {read.length} of {detail.readers.length}
              </span>
              <span className="text-muted"> · “read” means they opened it in the portal.</span>
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <ReaderColumn title="Not opened yet" people={unread.map((r) => ({ key: r.kind + r.id, name: r.name, note: r.kind === 'TEACHER' ? 'Teacher' : '' }))} />
              <ReaderColumn title="Opened" people={read.map((r) => ({ key: r.kind + r.id, name: r.name, note: when(r.readAt!) }))} />
            </div>
          </div>
        )}
        {detail && detail.status === 'WITHDRAWN' && <p className="text-[13.5px] text-muted">Withdrawn {when(detail.withdrawnAt!)}. Readers no longer see it.</p>}
        {detail && detail.revisions.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">Earlier versions</h3>
            <ul className="flex flex-col gap-3">
              {detail.revisions.map((r) => (
                <li key={r.replacedAt} className="border border-line px-4 py-3 text-[13.5px]">
                  <p className="font-medium">{r.title}</p>
                  <p className="text-[12px] text-muted">
                    Replaced {when(r.replacedAt)} by {r.by}
                  </p>
                  <p className="mt-2 line-clamp-4 whitespace-pre-line text-muted">{r.body}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}

function ReaderColumn({ title, people }: { title: string; people: { key: string; name: string; note: string }[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">
        {title} ({people.length})
      </h3>
      {people.length ? (
        <ul className="flex max-h-64 flex-col divide-y divide-line overflow-y-auto border border-line">
          {people.map((p) => (
            <li key={p.key} className="flex justify-between gap-3 px-3 py-2 text-[13px]">
              <span>{p.name}</span>
              <span className="text-muted">{p.note}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted">Nobody.</p>
      )}
    </div>
  )
}

/** Confirm a withdrawal (or discarding a draft). */
export function WithdrawModal({ api, base, item, onClose, onDone }: { api: ApiClient; base: string; item: ManagedAnnouncementDTO; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const draft = item.status === 'DRAFT'
  async function submit() {
    setBusy(true)
    const res = await api.post(`${base}/${item.id}/withdraw`, {})
    setBusy(false)
    if (!res.ok) return setError(res.error)
    onDone()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={draft ? 'Discard this draft?' : 'Withdraw this announcement?'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="danger" loading={busy} onClick={submit}>
            {draft ? 'Discard draft' : 'Withdraw'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[14px] text-muted">
        <p>
          “{item.title}”{' '}
          {draft ? 'was never published. It is kept on record as withdrawn.' : 'disappears for every reader. It stays on record here, marked withdrawn, and cannot be published again.'}
        </p>
        {error && <p className="text-danger">{error}</p>}
      </div>
    </Modal>
  )
}
