import { AlertCircle, Check, Pencil, Plus, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'

import { Button, IconButton } from '../../components/Button'
import { Input, Select } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/Toast'
import { Badge, Card, Chip, EmptyState, Skeleton } from '../../components/ui'
import type { BankQuestionDTO, QuestionBankDTO, QuizQuestionInput } from '../../contracts/quizzes'
import { cx } from '../../lib/cx'
import { teacherApi } from '../../lib/teacher-api'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { PageHeader } from '../components/ui'
import { QuestionEditor } from './QuestionEditor'
import { numericLabel, QUESTION_TYPE_META } from './quiz-meta'

/*
  /teach/question-bank (M10): reusable questions kept under each subject.

  Every teacher of a subject can read its bank and copy questions into a
  draft quiz from the quiz's page. Only the author edits or deletes a bank
  question. Copies go both ways, so nothing here changes a quiz or a mark.
*/
type Load = { status: 'loading' } | { status: 'error'; error: string } | { status: 'ready'; data: QuestionBankDTO }

export function TeacherQuestionBank() {
  useDocumentTitle('Question bank · Teaching studio')
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<BankQuestionDTO | 'new' | null>(null)
  const [deleting, setDeleting] = useState<BankQuestionDTO | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    let live = true
    setLoad({ status: 'loading' })
    teacherApi.get<QuestionBankDTO>('/api/teacher/question-bank').then((res) => {
      if (live) setLoad(res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error })
    })
    return () => {
      live = false
    }
  }, [reload])

  const subjects = load.status === 'ready' ? load.data.subjects : []
  const wanted = params.get('subject')
  const subjectId = wanted && subjects.some((s) => s.id === wanted) ? wanted : (subjects[0]?.id ?? '')
  const items = useMemo(() => {
    if (load.status !== 'ready') return []
    const term = query.trim().toLowerCase()
    return load.data.items.filter((i) => i.subjectId === subjectId).filter((i) => !term || `${i.prompt} ${i.topic}`.toLowerCase().includes(term))
  }, [load, subjectId, query])
  const topics = [...new Set(items.map((i) => i.topic))]

  async function remove() {
    if (!deleting) return
    setBusy(true)
    setActionError('')
    const res = await teacherApi.del<unknown>(`/api/teacher/question-bank/${deleting.id}`)
    setBusy(false)
    setDeleting(null)
    if (!res.ok) return setActionError(res.error)
    toast('Removed from the bank')
    setReload((n) => n + 1)
  }

  return (
    <section className="flex flex-col gap-7">
      <PageHeader
        eyebrow="Teaching studio"
        title="Question bank"
        description="Questions kept under each subject, to copy into any of your quizzes. Copies never change a quiz already published, or a mark already given."
        actions={
          load.status === 'error' ? (
            <Button variant="secondary" icon={<RotateCw className="size-4" aria-hidden />} onClick={() => setReload((n) => n + 1)}>
              Try again
            </Button>
          ) : (
            <Button icon={<Plus className="size-4" aria-hidden />} disabled={!subjectId} onClick={() => setEditing('new')}>
              Add question
            </Button>
          )
        }
      />

      {(load.status === 'error' || actionError) && (
        <div role="alert" className="flex items-center gap-2 border border-[rgb(160_48_36/0.25)] bg-danger-soft px-4 py-3 text-[14px] text-danger">
          <AlertCircle className="size-4" aria-hidden />
          {load.status === 'error' ? load.error : actionError}
        </div>
      )}
      {load.status === 'loading' && <Skeleton className="h-72" />}
      {load.status === 'ready' && subjects.length === 0 && (
        <EmptyState title="No subjects on your courses" body="A bank belongs to a subject. Once a subject is linked to one of your courses, its bank appears here." />
      )}

      {subjects.length > 0 && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {subjects.map((s) => (
              <Chip key={s.id} active={s.id === subjectId} onClick={() => setParams({ subject: s.id }, { replace: true })}>
                {s.name}
                <span className="figures text-[11.5px] opacity-70">{s.questionCount}</span>
              </Chip>
            ))}
          </div>
          <Input label="Search this bank" hideLabel placeholder="Search questions or topics…" value={query} onChange={(e) => setQuery(e.target.value)} className="max-w-sm" />
        </div>
      )}

      {load.status === 'ready' && subjectId && items.length === 0 && (
        <EmptyState
          title={query.trim() ? 'No question matches that search' : 'This bank is empty'}
          body={query.trim() ? 'Try another word.' : 'Add a question here, or use “Save to bank” on any question in one of your quizzes.'}
        />
      )}

      {topics.map((topic) => (
        <Card key={topic || 'none'} className="flex flex-col">
          <h2 className="border-b border-line px-5 py-3 text-[13px] font-semibold">{topic || 'No topic'}</h2>
          <ul className="flex flex-col divide-y divide-line">
            {items
              .filter((i) => i.topic === topic)
              .map((item) => (
                <li key={item.id} className="flex flex-col gap-2 px-5 py-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <p className="min-w-0 flex-1 text-[14px] leading-relaxed whitespace-pre-line">{item.prompt}</p>
                    <Badge>{QUESTION_TYPE_META[item.type].label}</Badge>
                    <span className="figures text-[12.5px] text-muted">
                      {item.points} {item.points === 1 ? 'pt' : 'pts'}
                    </span>
                  </div>
                  {item.options.length > 0 && (
                    <ul className="flex flex-col gap-1">
                      {item.options.map((o) => {
                        const correct = item.correctOptionIds.includes(o.id)
                        return (
                          <li key={o.id} className={cx('flex items-center gap-2 text-[13px]', correct ? 'font-medium text-lime-ink' : 'text-muted')}>
                            {correct ? <Check className="size-3.5 shrink-0" aria-hidden /> : <span className="size-3.5 shrink-0" aria-hidden />}
                            {o.text}
                            {correct && <span className="sr-only"> (correct)</span>}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  {item.numeric && <p className="figures text-[13px] font-medium text-lime-ink">Answer: {numericLabel(item.numeric)}</p>}
                  {item.type === 'SHORT_ANSWER' && item.modelAnswer && <p className="text-[12.5px] text-muted">Marking guide: {item.modelAnswer}</p>}
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                    <span>By {item.authorName}</span>
                    {item.editable && (
                      <span className="ml-auto flex gap-1">
                        <IconButton aria-label="Edit this question" onClick={() => setEditing(item)}>
                          <Pencil className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton aria-label="Remove this question from the bank" onClick={() => setDeleting(item)}>
                          <Trash2 className="size-4" aria-hidden />
                        </IconButton>
                      </span>
                    )}
                  </div>
                </li>
              ))}
          </ul>
        </Card>
      ))}

      {editing && load.status === 'ready' && (
        <BankEditor
          item={editing === 'new' ? null : editing}
          subjects={subjects}
          defaultSubjectId={subjectId}
          onClose={() => setEditing(null)}
          onSaved={(item, isNew) => {
            setEditing(null)
            toast(isNew ? 'Added to the bank' : 'Question saved')
            setParams({ subject: item.subjectId }, { replace: true })
            setReload((n) => n + 1)
          }}
        />
      )}

      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Remove this question from the bank?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)} disabled={busy}>
              Keep it
            </Button>
            <Button variant="danger" loading={busy} onClick={remove}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-[14px] leading-relaxed">Quizzes that already copied it keep their copy. This cannot be undone.</p>
      </Modal>
    </section>
  )
}

function BankEditor({
  item,
  subjects,
  defaultSubjectId,
  onClose,
  onSaved,
}: {
  item: BankQuestionDTO | null
  subjects: { id: string; name: string }[]
  defaultSubjectId: string
  onClose: () => void
  onSaved: (item: BankQuestionDTO, isNew: boolean) => void
}) {
  const [subjectId, setSubjectId] = useState(item?.subjectId ?? defaultSubjectId)
  const [topic, setTopic] = useState(item?.topic ?? '')
  return (
    <QuestionEditor
      question={item}
      title={item ? 'Edit bank question' : 'Add to the bank'}
      onClose={onClose}
      extra={
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Input label="Topic" optional placeholder="For example: Fronts" value={topic} onChange={(e) => setTopic(e.target.value)} />
        </div>
      }
      onSave={async (input: QuizQuestionInput) => {
        const body = { ...input, subjectId, topic: topic.trim() }
        const res = item ? await teacherApi.put<BankQuestionDTO>(`/api/teacher/question-bank/${item.id}`, body) : await teacherApi.post<BankQuestionDTO>('/api/teacher/question-bank', body)
        if (!res.ok) return res.fieldErrors ? Object.values(res.fieldErrors)[0] : res.error
        onSaved(res.data, !item)
        return null
      }}
    />
  )
}
