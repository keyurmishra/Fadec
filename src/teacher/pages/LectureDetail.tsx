import { AlertCircle, ArrowLeft, Check, ExternalLink, Link2, Plus, RotateCw, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { Button } from '../../components/Button'
import { Checkbox, Input, Select } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/Toast'
import { Badge, EmptyState, Skeleton, type Tone } from '../../components/ui'
import type { LectureProgressStatsDTO, LectureVideoDTO } from '../../contracts/lectures'
import type { LectureResourceDTO, TeacherLectureDetailDTO } from '../../contracts/teaching'
import { cx } from '../../lib/cx'
import { teacherApi } from '../../lib/teacher-api'
import { formatBytes, uploadFile } from '../../lib/upload'
import { FileIcon, UPLOAD_HINT, UploadButton } from '../../components/Files'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader, Panel, ProgressBar } from '../components/ui'

/*
  One lecture, everything about it: editable details, attached resources, the
  availability window, the video link and the progress students report.

  The detail endpoint is the only source of truth. Every mutation answers with
  the fresh lecture, so the form, the checklist and the statistics cannot drift
  from what the server holds.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: TeacherLectureDetailDTO } | { status: 'error'; error: string; code: number }

const PROVIDER_LABEL: Record<Extract<LectureVideoDTO, { kind: 'EMBED' }>['provider'], string> = {
  YOUTUBE: 'YouTube (privacy-enhanced mode)',
  VIMEO: 'Vimeo',
  DRIVE: 'Google Drive',
}

/** How the student portal will play the saved link, as the server decided it. */
function videoSummary(video: LectureVideoDTO | null): { label: string; tone: Tone; detail: string } {
  if (!video) return { label: 'No video link', tone: 'neutral', detail: 'Students see the notes and resources only.' }
  if (video.kind === 'EMBED') return { label: 'Plays in the portal', tone: 'lime', detail: `Embedded from ${PROVIDER_LABEL[video.provider]}.` }
  return { label: 'Opens in a new tab', tone: 'amber', detail: `${video.host} is not one of the embedded services, so students get a link to it.` }
}

const RESOURCE_KINDS: { value: LectureResourceDTO['kind']; label: string }[] = [
  { value: 'LINK', label: 'Reading link' },
  { value: 'OTHER', label: 'Other link' },
]

const toInput = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const fromInput = (value: string) => (value ? new Date(value).toISOString() : null)

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

const sizeLabel = (bytes: number | null) => (bytes === null ? null : `${(bytes / 1_000_000).toFixed(1)} MB`)

export function TeacherLectureDetail() {
  const { lectureId = '' } = useParams()
  const toast = useToast()
  const base = `/api/teacher/lectures/${lectureId}`

  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState<'details' | 'video' | 'availability' | 'publish' | 'resource' | null>(null)
  const [actionError, setActionError] = useState('')

  const [title, setTitle] = useState('')
  const [minutes, setMinutes] = useState('')
  const [notes, setNotes] = useState('')
  const [detailError, setDetailError] = useState('')

  const [videoUrl, setVideoUrl] = useState('')
  const [videoError, setVideoError] = useState('')

  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [isPreview, setIsPreview] = useState(false)
  const [availabilityError, setAvailabilityError] = useState('')

  const [resourceOpen, setResourceOpen] = useState(false)
  const [resTitle, setResTitle] = useState('')
  const [resKind, setResKind] = useState<LectureResourceDTO['kind']>('LINK')
  const [resUrl, setResUrl] = useState('')
  const [resError, setResError] = useState('')
  const [pendingResource, setPendingResource] = useState<LectureResourceDTO | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')

  const titleOf = (load: Load) => (load.status === 'ready' ? load.data.title : 'Lecture')
  useDocumentTitle(`${titleOf(state)} · Teaching studio`)

  function hydrate(data: TeacherLectureDetailDTO) {
    setTitle(data.title)
    setMinutes(String(data.estimatedMinutes))
    setNotes(data.body ?? '')
    setVideoUrl(data.videoUrl ?? '')
    setVideoError('')
    setFrom(toInput(data.availability.availableFrom))
    setUntil(toInput(data.availability.availableUntil))
    setIsPreview(data.isPreview)
    setDetailError('')
    setAvailabilityError('')
  }

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    teacherApi.get<TeacherLectureDetailDTO>(base).then((res) => {
      if (cancelled) return
      if (!res.ok) {
        setState({ status: 'error', error: res.error, code: res.status })
        return
      }
      setState({ status: 'ready', data: res.data })
      hydrate(res.data)
    })
    return () => {
      cancelled = true
    }
    // hydrate only uses setters, so the request lifecycle is the only dependency
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, reload])

  async function send(method: 'PATCH' | 'POST' | 'DELETE', path: string, body?: unknown) {
    setActionError('')
    const res =
      method === 'PATCH'
        ? await teacherApi.patch<TeacherLectureDetailDTO>(path, body ?? {})
        : method === 'POST'
          ? await teacherApi.post<TeacherLectureDetailDTO>(path, body ?? {})
          : await teacherApi.del<TeacherLectureDetailDTO>(path)
    if (!res.ok) {
      setActionError(res.error)
      return null
    }
    setState({ status: 'ready', data: res.data })
    hydrate(res.data)
    return res.data
  }

  async function saveDetails() {
    if (state.status !== 'ready') return
    const clean = title.trim()
    if (clean.length < 2) {
      setDetailError('Enter a title of at least 2 characters.')
      return
    }
    const mins = Number(minutes)
    if (!Number.isInteger(mins) || mins < 1 || mins > 600) {
      setDetailError('Duration must be a whole number of minutes between 1 and 600.')
      return
    }
    setDetailError('')
    setBusy('details')
    const data = await send('PATCH', base, {
      title: clean,
      estimatedMinutes: mins,
      body: notes,
    })
    setBusy(null)
    if (data) toast('Lecture saved')
  }

  async function saveVideo() {
    setVideoError('')
    setActionError('')
    setBusy('video')
    const res = await teacherApi.patch<TeacherLectureDetailDTO>(base, { videoUrl: videoUrl.trim() || null })
    setBusy(null)
    if (!res.ok) {
      if (res.fieldErrors?.videoUrl) setVideoError(res.fieldErrors.videoUrl)
      else setActionError(res.error)
      return
    }
    setState({ status: 'ready', data: res.data })
    hydrate(res.data)
    toast(res.data.videoUrl ? 'Video link saved' : 'Video link removed')
  }

  async function saveAvailability() {
    const fromIso = fromInput(from)
    const untilIso = fromInput(until)
    if (fromIso && untilIso && Date.parse(untilIso) <= Date.parse(fromIso)) {
      setAvailabilityError('The closing date must be after the opening date.')
      return
    }
    setAvailabilityError('')
    setBusy('availability')
    const data = await send('PATCH', base, { availableFrom: fromIso, availableUntil: untilIso, isPreview })
    setBusy(null)
    if (data) toast('Availability saved')
  }

  async function setPublished(next: boolean) {
    setBusy('publish')
    const data = await send('POST', `${base}/${next ? 'publish' : 'unpublish'}`)
    setBusy(null)
    if (data) toast(next ? 'Lecture published' : 'Lecture unpublished')
  }

  function openResource() {
    setResourceOpen(true)
    setResTitle('')
    setResKind('LINK')
    setResUrl('')
    setResError('')
  }

  async function submitResource() {
    const clean = resTitle.trim()
    if (clean.length < 2) {
      setResError('Enter a title of at least 2 characters.')
      return
    }
    let url = resUrl.trim()
    if (!url) {
      setResError('Paste the https link students should open.')
      return
    }
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`
    setResError('')
    setBusy('resource')
    const data = await send('POST', `${base}/resources`, { title: clean, kind: resKind, externalUrl: url, sizeBytes: null })
    setBusy(null)
    if (!data) return
    setResourceOpen(false)
    toast('Resource added')
  }

  async function uploadResource(file: File) {
    setUploadError('')
    setUploading(true)
    const res = await uploadFile<TeacherLectureDetailDTO>(`${base}/files`, file)
    setUploading(false)
    if (!res.ok) return setUploadError(res.fieldErrors?.file ?? res.error)
    setState({ status: 'ready', data: res.data })
    toast(`${file.name} uploaded`)
  }

  async function removeResource() {
    if (!pendingResource) return
    setBusy('resource')
    const data = await send('DELETE', `${base}/resources/${pendingResource.id}`)
    setBusy(null)
    if (!data) return
    setPendingResource(null)
    toast('Resource removed')
  }

  if (state.status === 'loading') {
    return (
      <div className="flex flex-col gap-6" role="status" aria-label="Loading lecture">
        <Skeleton className="h-24" />
        <div className="grid gap-6 xl:grid-cols-[1.7fr_1fr]">
          <Skeleton className="h-96" />
          <Skeleton className="h-72" />
        </div>
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <section className="flex flex-col gap-6">
        <Link to="/teach/lectures" className="inline-flex items-center gap-2 text-[13px] text-muted hover:text-fg">
          <ArrowLeft className="size-4" aria-hidden />
          All lectures
        </Link>
        <div className="flex flex-col gap-4 border border-line bg-surface p-6">
          <h1 className="font-display text-[26px]">{state.code === 404 ? 'This lecture is not in one of your courses' : 'The lecture could not be loaded'}</h1>
          <p role="alert" className="flex items-start gap-2.5 text-[14px] text-danger">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {state.error}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
            <Button to="/teach/lectures" variant="ghost">
              Back to lectures
            </Button>
          </div>
        </div>
      </section>
    )
  }

  const lecture = state.data
  const video = videoSummary(lecture.video)
  const videoDirty = videoUrl.trim() !== (lecture.videoUrl ?? '')
  const unmet = lecture.publish.requirements.filter((r) => !r.satisfied)
  const isPublished = lecture.status === 'PUBLISHED'
  const availabilityTone: Tone = lecture.availability.status === 'SCHEDULED' ? 'amber' : lecture.availability.status === 'EXPIRED' ? 'danger' : 'lime'
  const availabilityLabel =
    lecture.availability.status === 'SCHEDULED' ? 'Scheduled' : lecture.availability.status === 'EXPIRED' ? 'Closed to students' : 'Available now'

  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
        <Link to="/teach/lectures" className="inline-flex items-center gap-2 hover:text-fg">
          <ArrowLeft className="size-4" aria-hidden />
          All lectures
        </Link>
        <span aria-hidden className="text-faint">
          /
        </span>
        <Link to={`/teach/courses/${lecture.courseId}/curriculum`} className="hover:text-fg">
          {lecture.courseTitle} curriculum
        </Link>
      </div>

      <PageHeader
        eyebrow={`${lecture.courseTitle} · ${lecture.chapterTitle}`}
        title={lecture.title}
        description={`${lecture.kind === 'VIDEO' ? 'Video lecture' : 'Text lecture'} · ${lecture.estimatedMinutes} min · ${lecture.sectionTitle} → ${lecture.chapterTitle}`}
        actions={
          <>
            <Badge tone={isPublished ? 'lime' : 'neutral'}>{isPublished ? 'Published' : 'Draft'}</Badge>
            {isPublished ? (
              <Button variant="secondary" loading={busy === 'publish'} onClick={() => setPublished(false)}>
                Unpublish
              </Button>
            ) : (
              <Button
                loading={busy === 'publish'}
                disabled={!lecture.publish.canPublish}
                title={lecture.publish.canPublish ? undefined : 'Complete the publish checklist first'}
                onClick={() => setPublished(true)}
              >
                Publish lecture
              </Button>
            )}
          </>
        }
      />

      {actionError && (
        <div role="alert" className="flex items-start gap-2.5 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[13.5px] text-danger">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="flex-1">{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="text-[12px] underline underline-offset-4">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.7fr_1fr]">
        <div className="flex flex-col gap-6">
          <Panel title="Lecture details" description="Title, length and the notes students read.">
            <div className="flex flex-col gap-4 px-5 py-4">
              <Input label="Title" value={title} onChange={(e) => setTitle(e.target.value)} error={detailError.startsWith('Enter a title') ? detailError : undefined} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Input label="Duration (minutes)" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
                <div className="flex flex-col gap-2">
                  <span className="text-[12.5px] font-medium text-fg">Type</span>
                  <span className="flex h-12 items-center border border-line-strong bg-surface-2 px-3.5 text-[14.5px] text-muted">
                    {lecture.kind === 'VIDEO' ? 'Video lecture' : 'Text lecture'}
                  </span>
                </div>
              </div>

                <div className="flex flex-col gap-2">
                  <label htmlFor="lecture-notes" className="text-[12.5px] font-medium text-fg">
                    Lecture notes
                  </label>
                  <textarea
                    id="lecture-notes"
                    rows={10}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="min-h-40 w-full resize-y rounded-[3px] border border-line-strong bg-surface px-3.5 py-3 text-[14.5px] leading-relaxed text-fg focus:border-amber-deep focus:shadow-[0_0_0_3px_rgb(176_118_28/0.18)] focus:outline-none"
                  />
                  <p className="text-[12.5px] text-muted">
                    {notes.trim().length} characters.{' '}
                    {lecture.kind === 'TEXT'
                      ? 'At least 40 are needed before this lecture can be published.'
                      : 'Optional for a video lecture. Students see them as plain text under the video.'}
                  </p>
                </div>

              {detailError && !detailError.startsWith('Enter a title') && (
                <p role="alert" className="flex items-center gap-1.5 text-[13px] text-danger">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden />
                  {detailError}
                </p>
              )}

              <div className="flex justify-end">
                <Button size="sm" loading={busy === 'details'} onClick={saveDetails}>
                  Save details
                </Button>
              </div>
            </div>
          </Panel>

          <Panel
            title="Resources"
            description="Files and links students open alongside this lecture."
            action={
              <span className="flex gap-2">
                <UploadButton onFile={uploadResource} busy={uploading} />
                <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" aria-hidden />} onClick={openResource}>
                  Add a link
                </Button>
              </span>
            }
          >
            {uploadError && (
              <p role="alert" className="border-b border-line bg-danger-soft px-5 py-2.5 text-[13px] text-danger">
                {uploadError}
              </p>
            )}
            {lecture.resources.length === 0 ? (
              <EmptyState
                className="border-0"
                title="No resources yet"
                body={`Upload a handout, slides or charts, or add a reading link. ${UPLOAD_HINT}`}
              />
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {lecture.resources.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <span className="flex size-8 shrink-0 items-center justify-center border border-line bg-surface-2 text-muted" aria-hidden>
                      {r.file ? <FileIcon kind={r.file.kind} /> : <Link2 className="size-4" />}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      {r.file ? (
                        <a href={r.file.downloadUrl} download className="truncate text-[13.5px] font-medium underline decoration-transparent underline-offset-4 hover:decoration-amber">
                          {r.title}
                        </a>
                      ) : r.externalUrl ? (
                        <a
                          href={r.externalUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="truncate text-[13.5px] font-medium underline decoration-transparent underline-offset-4 hover:decoration-amber"
                        >
                          {r.title}
                        </a>
                      ) : (
                        <span className="truncate text-[13.5px] font-medium">{r.title}</span>
                      )}
                      <span className="truncate text-[11.5px] text-muted">
                        {r.file ? `${r.file.name} · ${formatBytes(r.file.sizeBytes)}` : r.kind}
                        {r.externalUrl ? ` · ${new URL(r.externalUrl).host}` : ''}
                        {!r.file && sizeLabel(r.sizeBytes) ? ` · ${sizeLabel(r.sizeBytes)}` : ''}
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove resource ${r.title}`}
                      title="Remove resource"
                      onClick={() => setPendingResource(r)}
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-[2px] text-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-deep"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Availability" description="When students may open this lecture.">
            <div className="flex flex-col gap-4 px-5 py-4">
              <Checkbox label="Free preview — plays before a student enrols" checked={isPreview} onChange={(e) => setIsPreview(e.target.checked)} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Input label="Opens" type="datetime-local" value={from} hint="Empty means immediately." onChange={(e) => setFrom(e.target.value)} />
                <Input
                  label="Closes"
                  type="datetime-local"
                  value={until}
                  error={availabilityError || undefined}
                  hint="Empty means no end date."
                  onChange={(e) => setUntil(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <span className="flex items-center gap-2 text-[12.5px] text-muted">
                  Current state
                  <Badge tone={availabilityTone}>{availabilityLabel}</Badge>
                </span>
                <Button size="sm" loading={busy === 'availability'} onClick={saveAvailability}>
                  Save availability
                </Button>
              </div>
            </div>
          </Panel>
        </div>

        <div className="flex flex-col gap-6">
          <Panel title="Video" description="A link to the lecture video on a service the academy uses.">
            {lecture.kind === 'VIDEO' ? (
              <div className="flex flex-col gap-3 px-5 py-4">
                <Input
                  label="Video link"
                  type="url"
                  inputMode="url"
                  placeholder="https://www.youtube.com/watch?v=…"
                  value={videoUrl}
                  error={videoError || undefined}
                  hint="YouTube, Vimeo and Google Drive links play inside the portal. Any other https link opens in a new tab."
                  onChange={(e) => {
                    setVideoUrl(e.target.value)
                    setVideoError('')
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-[12.5px] text-muted">
                    Saved
                    <Badge tone={video.tone}>{video.label}</Badge>
                  </span>
                  <Button size="sm" loading={busy === 'video'} disabled={!videoDirty} onClick={saveVideo}>
                    Save video link
                  </Button>
                </div>
                <p className="text-[12.5px] leading-relaxed text-muted">{video.detail}</p>
                {lecture.video && (
                  <a
                    href={lecture.video.sourceUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex w-fit items-center gap-1.5 text-[12.5px] underline decoration-line-strong underline-offset-4 hover:decoration-amber"
                  >
                    <ExternalLink className="size-3.5" aria-hidden />
                    Open the saved link
                  </a>
                )}
                {!lecture.videoUrl && lecture.mediaStatus === 'READY' && (
                  <p className="border border-dashed border-line-strong bg-bg/60 px-3.5 py-3 text-[12.5px] leading-relaxed text-muted">
                    The sample data marks this lecture's media as ready, but there is no video behind it. Students see "No video yet" until you add a link.
                  </p>
                )}
                <p className="text-[11.5px] leading-relaxed text-faint">
                  Make sure the video's own sharing settings let your students watch it. Uploading video files to FADEC is not part of this build.
                </p>
              </div>
            ) : (
              <p className="px-5 py-4 text-[13px] leading-relaxed text-muted">This is a text lecture: students read the notes, so no video is required.</p>
            )}
          </Panel>

          <ProgressStats progress={lecture.progress} published={isPublished} />

          <Panel title="Publish checklist" description={lecture.publish.canPublish ? 'Every requirement is met.' : `${unmet.length} requirement${unmet.length === 1 ? '' : 's'} outstanding`}>
            <ul className="flex flex-col divide-y divide-line">
              {lecture.publish.requirements.map((r) => (
                <li key={r.key} className="flex items-start gap-2.5 px-5 py-3">
                  <span
                    className={cx(
                      'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                      r.satisfied ? 'border-[rgb(47_107_79/0.4)] bg-lime-soft text-lime-ink' : 'border-line-strong text-faint',
                    )}
                    aria-hidden
                  >
                    {r.satisfied ? <Check className="size-2.5" strokeWidth={3} /> : <X className="size-2.5" />}
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className={cx('text-[13px]', r.satisfied ? 'text-muted' : 'font-medium text-fg')}>
                      {r.label}
                      <span className="sr-only">{r.satisfied ? ' — met' : ' — not met'}</span>
                    </span>
                    {!r.satisfied && r.detail && <span className="text-[11.5px] text-muted">{r.detail}</span>}
                  </span>
                </li>
              ))}
            </ul>
            <div className="border-t border-line px-5 py-3">
              {isPublished ? (
                <Button size="sm" variant="secondary" className="w-full" loading={busy === 'publish'} onClick={() => setPublished(false)}>
                  Unpublish lecture
                </Button>
              ) : (
                <Button size="sm" className="w-full" loading={busy === 'publish'} disabled={!lecture.publish.canPublish} onClick={() => setPublished(true)}>
                  {lecture.publish.canPublish ? 'Publish lecture' : 'Complete the checklist to publish'}
                </Button>
              )}
            </div>
          </Panel>

          <div className="flex flex-col gap-1.5 border border-line bg-surface px-5 py-4 text-[12px] text-muted">
            <span>Updated {dateLabel(lecture.updatedAt)}</span>
            <span>
              {lecture.courseStatus === 'PUBLISHED' ? 'Course is live' : `Course is ${lecture.courseStatus.toLowerCase().replace('_', ' ')}`} · lecture #{lecture.position + 1} in its chapter
            </span>
          </div>
        </div>
      </div>

      <Modal
        open={resourceOpen}
        onClose={() => setResourceOpen(false)}
        title="Add a resource"
        footer={
          <>
            <Button variant="ghost" onClick={() => setResourceOpen(false)} disabled={busy === 'resource'}>
              Cancel
            </Button>
            <Button onClick={submitResource} loading={busy === 'resource'}>
              Add resource
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-[13px] leading-relaxed text-muted">
            A link to a reading or reference elsewhere. To give students a file, use Upload a file instead.
          </p>
          <Input label="Title" value={resTitle} autoFocus error={resError.startsWith('Enter a title') ? resError : undefined} onChange={(e) => setResTitle(e.target.value)} />
          <Select label="Kind" value={resKind} onChange={(e) => setResKind(e.target.value as LectureResourceDTO['kind'])}>
            {RESOURCE_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </Select>
          <Input
            label="URL"
            inputMode="url"
            placeholder="https://"
            value={resUrl}
            error={resError.startsWith('Paste') ? resError : undefined}
            onChange={(e) => setResUrl(e.target.value)}
          />
        </div>
      </Modal>

      <Modal
        open={!!pendingResource}
        onClose={() => setPendingResource(null)}
        title={`Remove “${pendingResource?.title ?? ''}”?`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPendingResource(null)} disabled={busy === 'resource'}>
              Keep it
            </Button>
            <Button variant="danger" onClick={removeResource} loading={busy === 'resource'}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-[14px] text-muted">Students lose it straight away. This cannot be undone{pendingResource?.file ? "; the file itself is kept until the office clears removed files" : ""}.</p>
      </Modal>
    </section>
  )
}

/** What the student portal records: who opened the lecture and who marked it complete. */
function ProgressStats({ progress, published }: { progress: LectureProgressStatsDTO; published: boolean }) {
  return (
    <Panel title="Student progress" description="Opened and marked complete by students on this course.">
      <dl className="grid grid-cols-3 divide-x divide-line border-b border-line">
        {[
          { k: 'Enrolled', v: progress.enrolled },
          { k: 'Opened', v: progress.opened },
          { k: 'Completed', v: progress.completed },
        ].map((s) => (
          <div key={s.k} className="flex flex-col gap-1 px-5 py-3">
            <dt className="text-[11.5px] text-muted">{s.k}</dt>
            <dd className="figures text-[21px] leading-none font-semibold">{s.v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1.5 px-5 py-3">
        {progress.completionPercent === null ? (
          <span className="text-[12px] text-muted">No students are enrolled on this course yet.</span>
        ) : (
          <>
            <span className="flex items-center justify-between text-[12px] text-muted">
              <span>Marked complete</span>
              <span className="figures">{progress.completionPercent}%</span>
            </span>
            <ProgressBar value={progress.completionPercent} label=" " />
          </>
        )}
        <span className="text-[11.5px] leading-relaxed text-muted">
          {published ? 'Students mark a lecture complete themselves.' : 'Students see this lecture once it is published.'} FADEC cannot see inside an embedded video, so
          watch time is not tracked.
        </span>
      </div>
    </Panel>
  )
}
