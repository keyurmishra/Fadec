import { Download } from 'lucide-react'

import type { CourseResultsDTO, ResultCellDTO } from '../contracts/quizzes'
import { cx } from '../lib/cx'
import { Button } from './Button'
import { Card, EmptyState } from './ui'

/*
  A course's results table (M10), shared by the teaching studio and the
  academy office. Every figure comes from the server. A cell without a result
  says why in words; nothing is shown as zero when it was not taken, and there
  is no combined course grade.
*/

export const CELL_LABEL: Record<ResultCellDTO['state'], string> = {
  RESULT: '',
  NOT_TAKEN: 'Not taken',
  IN_PROGRESS: 'In progress',
  MARKING: 'Being marked',
  NOT_RELEASED: 'Not released',
}

export function ResultCell({ cell }: { cell: ResultCellDTO }) {
  if (cell.state !== 'RESULT') return <span className={cx('text-[12px]', cell.state === 'NOT_TAKEN' ? 'text-faint' : 'text-muted')}>{CELL_LABEL[cell.state]}</span>
  return (
    <span className="flex flex-col items-end leading-tight">
      <span className={cx('figures text-[13.5px] font-semibold', cell.passed === false && 'text-danger')}>{cell.percent}%</span>
      <span className="figures text-[11px] text-muted">
        {cell.score}/{cell.maxScore}
        {cell.passed === false ? ' · below pass' : ''}
      </span>
    </span>
  )
}

const avg = (value: number | null) => (value === null ? '—' : `${value}%`)

export function ResultsTable({ results, csvHref }: { results: CourseResultsDTO; csvHref: string }) {
  if (!results.columns.length) {
    return <EmptyState title="Nothing to show yet" body="Results appear here once a quiz or an assignment on this course is published." />
  }
  if (!results.rows.length) {
    return <EmptyState title="No students enrolled" body="Results appear here once students are enrolled on this course." />
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12.5px] text-muted">
          Quizzes count each student’s best released attempt; assignments the latest published mark. Averages are plain means of the results shown, not a course grade.
        </p>
        <Button variant="secondary" size="sm" href={csvHref} icon={<Download className="size-4" aria-hidden />}>
          Download CSV
        </Button>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <caption className="sr-only">Results for {results.courseTitle}</caption>
          <thead className="text-[11.5px] text-muted">
            <tr className="border-b border-line align-bottom">
              <th scope="col" className="sticky left-0 bg-surface px-4 py-2.5 text-left font-semibold">
                Student
              </th>
              {results.columns.map((c) => (
                <th key={c.id} scope="col" className="min-w-[110px] px-3 py-2.5 text-right font-semibold">
                  <span className="block text-[10.5px] tracking-[0.06em] text-faint uppercase">{c.kind === 'QUIZ' ? 'Quiz' : 'Assignment'}</span>
                  <span className="block text-fg">{c.title}</span>
                  {c.subjectName && <span className="block font-normal">{c.subjectName}</span>}
                </th>
              ))}
              <th scope="col" className="min-w-[90px] px-3 py-2.5 text-right font-semibold">
                Quiz average
              </th>
              <th scope="col" className="min-w-[90px] px-4 py-2.5 text-right font-semibold">
                Assignment average
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {results.rows.map((row) => (
              <tr key={row.studentId}>
                <th scope="row" className="sticky left-0 bg-surface px-4 py-2.5 text-left font-normal">
                  <span className="block font-medium">{row.studentName}</span>
                  {row.studentNumber && <span className="figures block text-[11px] text-muted">{row.studentNumber}</span>}
                </th>
                {results.columns.map((c) => (
                  <td key={c.id} className="px-3 py-2.5 text-right">
                    <ResultCell cell={row.cells[c.id]} />
                  </td>
                ))}
                <td className="figures px-3 py-2.5 text-right">{avg(row.quizAverage)}</td>
                <td className="figures px-4 py-2.5 text-right">{avg(row.assignmentAverage)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-line-strong text-[12px] text-muted">
            <tr>
              <th scope="row" className="sticky left-0 bg-surface px-4 py-2.5 text-left font-semibold">
                Average
              </th>
              {results.columns.map((c) => (
                <td key={c.id} className="figures px-3 py-2.5 text-right">
                  {avg(c.averagePercent)}
                  <span className="block text-[10.5px]">
                    {c.resultCount} {c.resultCount === 1 ? 'result' : 'results'}
                  </span>
                </td>
              ))}
              <td />
              <td />
            </tr>
          </tfoot>
        </table>
      </Card>
    </div>
  )
}
