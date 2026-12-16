import { AlertCircle, Check, Plus, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { Button, IconButton } from '../../components/Button'
import { ChoiceCard, Input, Select, Textarea } from '../../components/Field'
import { Modal } from '../../components/Modal'
import type { QuizQuestionAuthoringDTO, QuizQuestionInput, QuizQuestionType } from '../../contracts/quizzes'
import { cx } from '../../lib/cx'
import { parseNumber } from '../../lib/parse-number'
import { QUESTION_TYPES, QUESTION_TYPE_META } from './quiz-meta'

/*
  The question form, shared by the quiz builder and the question bank. It
  checks what it can before sending, and shows the server's message when the
  server refuses: the server's rules are the ones that count.
*/


type OptionDraft = { key: number; text: string; correct: boolean }

let optionKey = 0
const blankOptions = (): OptionDraft[] => [0, 1, 2, 3].map(() => ({ key: ++optionKey, text: '', correct: false }))

/** The fields the editor starts from: a quiz question or a bank question. */
export type EditableQuestion = Pick<QuizQuestionAuthoringDTO, 'type' | 'prompt' | 'points' | 'options' | 'correctOptionIds' | 'modelAnswer' | 'numeric'>

/**
 * Add or edit one question. Returns the server's error message, or null on
 * success. `extra` renders above the type picker (the bank uses it for the
 * subject and topic), and `title` names the dialog.
 */
export function QuestionEditor({
  question,
  onClose,
  onSave,
  title,
  extra,
}: {
  question: EditableQuestion | null
  onClose: () => void
  onSave: (input: QuizQuestionInput) => Promise<string | null>
  title?: string
  extra?: ReactNode
}) {
  const [type, setType] = useState<QuizQuestionType>(question?.type ?? 'SINGLE_CHOICE')
  const [prompt, setPrompt] = useState(question?.prompt ?? '')
  const [points, setPoints] = useState(String(question?.points ?? 1))
  const [modelAnswer, setModelAnswer] = useState(question?.modelAnswer ?? '')
  const [truth, setTruth] = useState<'true' | 'false' | null>(question?.type === 'TRUE_FALSE' ? (question.correctOptionIds[0] as 'true' | 'false') : null)
  const [options, setOptions] = useState<OptionDraft[]>(() =>
    question && (question.type === 'SINGLE_CHOICE' || question.type === 'MULTIPLE_CHOICE')
      ? question.options.map((o) => ({ key: ++optionKey, text: o.text, correct: question.correctOptionIds.includes(o.id) }))
      : blankOptions(),
  )
  const [numericValue, setNumericValue] = useState(question?.numeric ? String(question.numeric.value) : '')
  const [tolerance, setTolerance] = useState(question?.numeric ? String(question.numeric.tolerance) : '0')
  const [unit, setUnit] = useState(question?.numeric?.unit ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const isChoice = type === 'SINGLE_CHOICE' || type === 'MULTIPLE_CHOICE'

  function toggleCorrect(key: number) {
    setOptions((rows) => rows.map((o) => (o.key === key ? { ...o, correct: type === 'MULTIPLE_CHOICE' ? !o.correct : true } : type === 'SINGLE_CHOICE' ? { ...o, correct: false } : o)))
  }

  async function save() {
    const value = Number(points)
    if (prompt.trim().length < 3) return setError('Write the question first.')
    if (!Number.isInteger(value) || value < 1 || value > 100) return setError('Give the question 1–100 points.')

    let input: QuizQuestionInput
    if (type === 'TRUE_FALSE') {
      if (!truth) return setError('Choose whether the statement is true or false.')
      input = { type, prompt: prompt.trim(), points: value, options: [], correctIndexes: [truth === 'true' ? 0 : 1], modelAnswer: '' }
    } else if (type === 'SHORT_ANSWER') {
      input = { type, prompt: prompt.trim(), points: value, options: [], correctIndexes: [], modelAnswer: modelAnswer.trim() }
    } else if (type === 'NUMERICAL') {
      const correct = parseNumber(numericValue)
      if (correct === null) return setError('Enter the correct value as a number.')
      const allowed = tolerance.trim() === '' ? 0 : parseNumber(tolerance)
      if (allowed === null || allowed < 0) return setError('Enter the tolerance as zero or a positive number.')
      input = { type, prompt: prompt.trim(), points: value, options: [], correctIndexes: [], modelAnswer: '', numericValue: correct, tolerance: allowed, unit: unit.trim() }
    } else {
      const filled = options.filter((o) => o.text.trim())
      if (filled.length < 2) return setError('Give at least two options.')
      const correct = filled.flatMap((o, i) => (o.correct ? [i] : []))
      if (!correct.length) return setError('Mark the correct option.')
      if (type === 'SINGLE_CHOICE' && correct.length > 1) return setError('Single choice takes exactly one correct option.')
      input = { type, prompt: prompt.trim(), points: value, options: filled.map((o) => ({ text: o.text.trim() })), correctIndexes: correct, modelAnswer: '' }
    }

    setSaving(true)
    setError('')
    const failure = await onSave(input)
    setSaving(false)
    if (failure) setError(failure)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title ?? (question ? 'Edit question' : 'Add question')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving}>
            {question ? 'Save question' : 'Add question'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {extra}
        <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
          <Select
            label="Type"
            value={type}
            hint={QUESTION_TYPE_META[type].hint}
            onChange={(e) => {
              const next = e.target.value as QuizQuestionType
              setType(next)
              if (next === 'SINGLE_CHOICE') setOptions((rows) => rows.map((o, i) => ({ ...o, correct: o.correct && rows.findIndex((r) => r.correct) === i })))
            }}
          >
            {QUESTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {QUESTION_TYPE_META[t].label}
              </option>
            ))}
          </Select>
          <Input label="Points" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)} />
        </div>

        <Textarea label={type === 'TRUE_FALSE' ? 'Statement' : 'Question'} rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />

        {type === 'TRUE_FALSE' && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">The statement is</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <ChoiceCard name="truth" checked={truth === 'true'} onChange={() => setTruth('true')} title="True" />
              <ChoiceCard name="truth" checked={truth === 'false'} onChange={() => setTruth('false')} title="False" />
            </div>
          </fieldset>
        )}

        {isChoice && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">Options, with the correct {type === 'MULTIPLE_CHOICE' ? 'ones' : 'one'} ticked</legend>
            {options.map((o, i) => (
              <div key={o.key} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleCorrect(o.key)}
                  aria-pressed={o.correct}
                  aria-label={`Option ${i + 1} is correct`}
                  className={cx(
                    'flex size-9 shrink-0 items-center justify-center border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-deep',
                    type === 'SINGLE_CHOICE' ? 'rounded-full' : 'rounded-[2px]',
                    o.correct ? 'border-[rgb(47_107_79/0.5)] bg-lime-soft text-lime-ink' : 'border-line-strong text-faint hover:text-muted',
                  )}
                >
                  <Check className="size-4" strokeWidth={o.correct ? 3 : 2} aria-hidden />
                </button>
                <Input label={`Option ${i + 1}`} hideLabel placeholder={`Option ${i + 1}`} value={o.text} className="flex-1" onChange={(e) => setOptions((rows) => rows.map((r) => (r.key === o.key ? { ...r, text: e.target.value } : r)))} />
                <IconButton aria-label={`Remove option ${i + 1}`} disabled={options.length <= 2} onClick={() => setOptions((rows) => rows.filter((r) => r.key !== o.key))}>
                  <X className="size-4" aria-hidden />
                </IconButton>
              </div>
            ))}
            {options.length < 8 && (
              <div>
                <Button variant="ghost" size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setOptions((rows) => [...rows, { key: ++optionKey, text: '', correct: false }])}>
                  Add option
                </Button>
              </div>
            )}
            <p className="text-[12px] text-muted">Empty options are dropped when you save.</p>
          </fieldset>
        )}

        {type === 'NUMERICAL' && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">The answer</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              <Input label="Correct value" inputMode="decimal" value={numericValue} onChange={(e) => setNumericValue(e.target.value)} />
              <Input label="Tolerance (±)" inputMode="decimal" value={tolerance} onChange={(e) => setTolerance(e.target.value)} />
              <Input label="Unit" optional placeholder="kt, °, min" value={unit} onChange={(e) => setUnit(e.target.value)} />
            </div>
            <p className="text-[12px] text-muted">
              Full points for any answer within the tolerance, inclusive; none outside it. A tolerance of 0 needs the exact value.
            </p>
          </fieldset>
        )}

        {type === 'SHORT_ANSWER' && (
          <Textarea label="Marking guide" optional rows={3} value={modelAnswer} onChange={(e) => setModelAnswer(e.target.value)} hint="Only you see this, next to each answer you mark." />
        )}

        {error && (
          <p role="alert" className="flex items-center gap-1.5 text-[13px] text-danger">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
