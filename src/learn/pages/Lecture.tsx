import { ArrowLeft, ArrowRight, Check, Clock, Download, ExternalLink, FileText, Link2, ListChecks, PlayCircle, RotateCw, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { Button } from '../../components/Button'
import { FileIcon } from '../../components/Files'
import { Badge, EmptyState, Skeleton } from '../../components/ui'
import type { LectureCompleteResultDTO, LectureProgressCountDTO, LectureVideoDTO, StudentLectureDTO } from '../../contracts/lectures'
import { studentApi } from '../../lib/student-api'
import { formatBytes } from '../../lib/upload'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { LectureProgress } from '../components/LectureProgress'
import { dateTimeLabel } from '../meta'

/*
  /learn/lectures/:lectureId: one open lecture.

  The server decides everything that matters here: whether the student may see
  it (anything else is 404), how the video plays (the embed URL is built from a
  checked link on the server), and what counts as complete. Notes are rendered
  as text, never as HTML, so nothing a teacher pastes can run in the browser.
  Opening this page is recorded as "opened"; completion is the student's own
  choice, because FADEC cannot see inside an embedded video.
*/
type Load = { status: 'loading' } | { status: 'ready'; data: StudentLectureDTO } | { status: 'error'; error: string; code: number }

const PROVIDER: Record<Extract<LectureVideoDTO, { kind: 'EMBED' }>['provider'], string> = { YOUTUBE: 'YouTube', VIMEO: 'Vimeo', DRIVE: 'Google Drive' }

export function StudentLecture() {
  const { lectureId = '' } = useParams()
  const [state, setState] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)

  useDocumentTitle(`${state.status === 'ready' ? state.data.title : 'Lecture'} · Student portal`)

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    studentApi.get<StudentLectureDTO>(`/api/student/lectures/${encodeURIComponent(lectureId)}`).then((res) => {
      if (!cancelled) setState(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error, code: res.status })
    })
    return () => {
      cancelled = true
    }
  }, [lectureId, reload])

  return (
    <div className="flex flex-col gap-6">
      {state.status === 'ready' ? (
        <Link
          to={`/learn/courses/${state.data.courseId}`}
          className="inline-flex min-h-9 w-fit items-center gap-2 text-[13px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {state.data.courseTitle}
        </Link>
      ) : (
        <Link
          to="/learn/courses"
          className="inline-flex min-h-9 w-fit items-center gap-2 text-[13px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg"
        >
          <ArrowLeft className="size-4" aria-hidden />
          My courses
        </Link>
      )}

      {state.status === 'loading' && (
        <div className="flex flex-col gap-4" role="status" aria-label="Loading lecture">
          <Skeleton className="h-10 w-96" />
          <Skeleton className="aspect-video w-full" />
        </div>
      )}

      {state.status === 'error' && state.code === 404 && (
        <EmptyState
          title="That lecture is not available"
          body="It may not be open yet, it may have closed, it may belong to a course you are not enrolled on, or the link may be old. Your course page lists every lecture with its dates."
          action={
            <Button to="/learn/courses" variant="secondary">
              Back to my courses
            </Button>
          }
        />
      )}

      {state.status === 'error' && state.code !== 404 && (
        <div role="alert" className="flex flex-col items-start gap-3 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          <span>{state.error}</span>
          <Button variant="secondary" size="sm" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}

      {state.status === 'ready' && <LectureView key={state.data.id} lecture={state.data} />}
    </div>
  )
}

function LectureView({ lecture }: { lecture: StudentLectureDTO }) {
  const [completedAt, setCompletedAt] = useState(lecture.completedAt)
  const [progress, setProgress] = useState<LectureProgressCountDTO | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function toggle() {
    setBusy(true)
    setError('')
    const res = await studentApi.post<LectureCompleteResultDTO>(`/api/student/lectures/${encodeURIComponent(lecture.id)}/complete`, { completed: !completedAt })
    setBusy(false)
    if (!res.ok) {
      setError(res.status === 404 ? 'This lecture is no longer open to you, so it could not be updated. Reload the course page to see why.' : res.error)
      return
    }
    setCompletedAt(res.data.completedAt)
    setProgress(res.data.progress)
  }

  return (
    <article className="flex flex-col gap-8">
      <header className="flex flex-col gap-2 border-b border-line pb-6">
        <p className="text-[11px] font-semibold tracking-[0.16em] text-amber-ink uppercase">
          {lecture.moduleTitle} · {lecture.chapterTitle}
        </p>
        <h1 className="font-display text-[30px] leading-[1.08] tracking-[-0.015em] md:text-[38px]">{lecture.title}</h1>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            {lecture.kind === 'VIDEO' ? <PlayCircle className="size-4" aria-hidden /> : <FileText className="size-4" aria-hidden />}
            {lecture.kind === 'VIDEO' ? 'Video lecture' : 'Reading'}
          </span>
          <span className="figures inline-flex items-center gap-1.5">
            <Clock className="size-4" aria-hidden />
            About {lecture.estimatedMinutes} min
          </span>
          {lecture.availableUntil && <span>Open until {dateTimeLabel(lecture.availableUntil)}</span>}
          {completedAt && <Badge tone="lime">Completed</Badge>}
        </p>
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-8">
          {lecture.kind === 'VIDEO' && <Video video={lecture.video} title={lecture.title} />}

          <section aria-labelledby="notes-heading" className="flex flex-col gap-3">
            <h2 id="notes-heading" className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">
              Notes
            </h2>
            {lecture.notes ? (
              // Plain text on purpose: React escapes it, and line breaks are kept by CSS.
              <div className="max-w-[70ch] text-[15.5px] leading-[1.75] break-words whitespace-pre-wrap">{lecture.notes}</div>
            ) : (
              <p className="text-[14px] text-muted">Your instructor has not written notes for this lecture.</p>
            )}
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          <section className="flex flex-col gap-3 border border-line bg-surface p-5">
            <h2 className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">Your progress</h2>
            <p className="text-[13.5px] leading-relaxed text-muted">
              {completedAt
                ? `You marked this lecture complete on ${dateTimeLabel(completedAt)}.`
                : 'When you have finished the video and notes, mark this lecture complete. Your instructor sees what you mark.'}
            </p>
            <Button
              variant={completedAt ? 'secondary' : 'primary'}
              loading={busy}
              aria-pressed={!!completedAt}
              icon={completedAt ? <Undo2 className="size-4" aria-hidden /> : <Check className="size-4" aria-hidden />}
              onClick={toggle}
            >
              {completedAt ? 'Mark as not complete' : 'Mark as complete'}
            </Button>
            {error && (
              <p role="alert" className="text-[13px] text-danger">
                {error}
              </p>
            )}
            {progress && (
              <div aria-live="polite">
                <LectureProgress progress={progress} compact />
              </div>
            )}
          </section>

          {lecture.quizzes.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">Check your understanding</h2>
              <ul className="flex flex-col divide-y divide-line border border-line bg-surface">
                {lecture.quizzes.map((q) => (
                  <li key={q.id}>
                    <Link to={`/learn/quizzes/${q.id}`} className="flex items-center gap-3 px-4 py-3 text-[13.5px] hover:bg-surface-2">
                      <ListChecks className="size-4 shrink-0 text-muted" aria-hidden />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium">{q.title}</span>
                        <span className="text-[11.5px] text-muted">
                          {q.status === 'OPEN' ? 'Open now' : q.status === 'SCHEDULED' ? 'Opens soon' : 'Closed'} · {q.attemptsUsed} of {q.attemptsAllowed}{' '}
                          {q.attemptsAllowed === 1 ? 'attempt' : 'attempts'} used
                          {q.bestPercent !== null ? ` · best ${q.bestPercent}%` : ''}
                        </span>
                      </span>
                      <ArrowRight className="size-3.5 shrink-0 text-muted" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="flex flex-col gap-3">
            <h2 className="text-[12px] font-semibold tracking-[0.12em] text-muted uppercase">Resources</h2>
            {lecture.resources.length === 0 ? (
              <p className="text-[13.5px] text-muted">No resources for this lecture.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line border border-line bg-surface">
                {lecture.resources.map((r) => (
                  <li key={r.id}>
                    {r.file ? (
                      <a href={r.file.downloadUrl} download className="flex items-center gap-3 px-4 py-3 text-[13.5px] hover:bg-surface-2">
                        <FileIcon kind={r.file.kind} className="shrink-0 text-muted" />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate font-medium">{r.title}</span>
                          <span className="truncate text-[11.5px] text-muted">
                            {r.file.name} · {formatBytes(r.file.sizeBytes)}
                          </span>
                        </span>
                        <Download className="size-3.5 shrink-0 text-muted" aria-hidden />
                        <span className="sr-only">(download)</span>
                      </a>
                    ) : (
                    <a
                      href={r.externalUrl ?? undefined}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="flex items-center gap-3 px-4 py-3 text-[13.5px] hover:bg-surface-2"
                    >
                      <Link2 className="size-4 shrink-0 text-muted" aria-hidden />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium">{r.title}</span>
                        <span className="truncate text-[11.5px] text-muted">{r.externalUrl ? hostOf(r.externalUrl) : ''}</span>
                      </span>
                      <ExternalLink className="size-3.5 shrink-0 text-muted" aria-hidden />
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      <nav aria-label="Lecture navigation" className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
        {lecture.previous ? (
          <Button to={`/learn/lectures/${lecture.previous.id}`} variant="ghost" icon={<ArrowLeft className="size-4" aria-hidden />}>
            <span className="max-w-[28ch] truncate">Previous: {lecture.previous.title}</span>
          </Button>
        ) : (
          <span />
        )}
        {lecture.next ? (
          <Button to={`/learn/lectures/${lecture.next.id}`} variant="secondary" iconRight={<ArrowRight className="size-4" aria-hidden />}>
            <span className="max-w-[28ch] truncate">Next: {lecture.next.title}</span>
          </Button>
        ) : (
          <Button to={`/learn/courses/${lecture.courseId}`} variant="secondary">
            Back to the course
          </Button>
        )}
      </nav>
    </article>
  )
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

function Video({ video, title }: { video: LectureVideoDTO | null; title: string }) {
  if (!video) {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 border border-dashed border-line-strong bg-surface-2 px-6 text-center">
        <PlayCircle className="size-7 text-faint" aria-hidden />
        <p className="font-medium">No video yet</p>
        <p className="max-w-[48ch] text-[13.5px] text-muted">Your instructor has not added a video link for this lecture. The notes and resources are below.</p>
      </div>
    )
  }
  if (video.kind === 'LINK') {
    return (
      <div className="flex flex-col items-start gap-3 border border-line bg-surface p-6">
        <p className="font-medium">This video is hosted on {video.host}</p>
        <p className="max-w-[56ch] text-[13.5px] text-muted">It opens in a new tab. Come back here to mark the lecture complete.</p>
        <Button href={video.sourceUrl} target="_blank" rel="noreferrer noopener" iconRight={<ExternalLink className="size-4" aria-hidden />}>
          Open video
        </Button>
      </div>
    )
  }
  return (
    <figure className="flex flex-col gap-2">
      <div className="aspect-video w-full overflow-hidden border border-line bg-navy">
        <iframe
          src={video.embedUrl}
          title={`Video: ${title}`}
          className="size-full"
          loading="lazy"
          // The player may run its own scripts in its own origin, and nothing else.
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
          allow="fullscreen; picture-in-picture; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
        <span>Played from {PROVIDER[video.provider]}.</span>
        <a href={video.sourceUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 underline decoration-line-strong underline-offset-4 hover:text-fg">
          Open on {PROVIDER[video.provider]}
          <ExternalLink className="size-3" aria-hidden />
        </a>
      </figcaption>
    </figure>
  )
}
