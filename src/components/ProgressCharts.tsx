import { useId, useState } from 'react'

import type { MonthlyPointDTO, PerformanceDTO } from '../contracts/attendance'
import { cx } from '../lib/cx'
import { AnimatedFigure } from './effects'

/*
  Monthly progress charts, shared by the student portal, the studio and the
  office. Every number comes from the server's PerformanceDTO. A month with no
  records is a gap in the line, never a zero, and the table view lists every
  value with how many records it is built from.

  Palette: three categorical hues checked with the dataviz validator against
  the chart surface (lightness band, chroma, colour-blind separation and
  contrast all pass), in a fixed order: attendance, assignments, quizzes.
*/
export const SERIES = [
  { key: 'attendance', label: 'Attendance', color: '#2e6aa8', unit: 'attended' },
  { key: 'assignments', label: 'Assignment marks', color: '#c07a14', unit: 'marked' },
  { key: 'quizzes', label: 'Quiz scores', color: '#7a4fa0', unit: 'attempts' },
] as const

type SeriesKey = (typeof SERIES)[number]['key']

const SURFACE = '#fdfbf7'
const GRID = 'rgb(15 33 55 / 0.12)'

const monthShort = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })
const monthLong = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const pct = (v: number | null) => (v === null ? '—' : `${v}%`)

/** Headline figures over the period, then the two charts and a table view. */
export function ProgressCharts({ performance, className }: { performance: PerformanceDTO; className?: string }) {
  const [table, setTable] = useState(false)
  const { totals, months } = performance
  const range = `${monthLong(months[0].month)} to ${monthLong(months.at(-1)!.month)}`
  const anything = months.some((m) => m.attendance.value !== null || m.assignments.value !== null || m.quizzes.value !== null || m.lecturesCompleted > 0)

  return (
    <section className={cx('flex flex-col gap-5', className)} aria-label="Monthly progress">
      <dl className="grid grid-cols-2 border border-line bg-surface md:grid-cols-4 md:divide-x md:divide-line">
        {[
          { k: 'Attendance', v: pct(totals.attendance.percent), d: `${totals.attendance.present + totals.attendance.late} of ${totals.attendance.present + totals.attendance.late + totals.attendance.absent} sessions` },
          { k: 'Average assignment mark', v: pct(totals.assignments.value), d: `${totals.assignments.count} published mark${totals.assignments.count === 1 ? '' : 's'}` },
          { k: 'Average quiz score', v: pct(totals.quizzes.value), d: `${totals.quizzes.count} released result${totals.quizzes.count === 1 ? '' : 's'}` },
          { k: 'Lectures completed', v: String(totals.lecturesCompleted), d: 'marked complete' },
        ].map((s) => (
          <div key={s.k} className="flex flex-col gap-1 px-5 py-4">
            <dt className="text-[11.5px] text-muted">{s.k}</dt>
            <dd className="figures font-display text-[30px] leading-none">
              <AnimatedFigure value={s.v} />
            </dd>
            <dd className="text-[11.5px] text-muted">{s.d}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12.5px] text-muted">{range}, by month. Gaps mean no records that month.</p>
        <button
          type="button"
          onClick={() => setTable((t) => !t)}
          aria-pressed={table}
          className="text-[12.5px] font-medium underline decoration-line-strong underline-offset-4 hover:decoration-amber"
        >
          {table ? 'Show charts' : 'Show as a table'}
        </button>
      </div>

      {!anything && <p className="border border-dashed border-line-strong bg-surface-2/50 px-4 py-3 text-[13px] text-muted">No attendance, marks, quiz results or completed lectures in these months yet.</p>}

      {table ? (
        <ProgressTable months={months} />
      ) : (
        <div className="grid gap-5 xl:grid-cols-[1.6fr_1fr]">
          <figure className="flex flex-col gap-3 border border-line bg-surface p-5">
            <figcaption className="flex flex-col gap-2">
              <span className="text-[13.5px] font-medium">Attendance, marks and quiz scores</span>
              <Legend />
            </figcaption>
            <PercentChart months={months} />
          </figure>
          <figure className="flex flex-col gap-3 border border-line bg-surface p-5">
            <figcaption className="text-[13.5px] font-medium">Lectures completed</figcaption>
            <LecturesChart months={months} />
          </figure>
        </div>
      )}
    </section>
  )
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
      {SERIES.map((s) => (
        <li key={s.key} className="inline-flex items-center gap-1.5">
          <svg width="16" height="8" aria-hidden>
            <line x1="1" y1="4" x2="15" y2="4" stroke={s.color} strokeWidth="2" strokeLinecap="round" />
          </svg>
          {s.label}
        </li>
      ))}
    </ul>
  )
}

const W = 560
const H = 220
const PAD = { top: 12, right: 16, bottom: 28, left: 40 }

function PercentChart({ months }: { months: MonthlyPointDTO[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const id = useId()
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const step = innerW / months.length
  const x = (i: number) => PAD.left + step * i + step / 2
  const y = (v: number) => PAD.top + innerH - (v / 100) * innerH

  // Each series breaks into runs of consecutive months that have a value.
  const runs = (key: SeriesKey) => {
    const out: Array<Array<{ i: number; v: number }>> = []
    let run: Array<{ i: number; v: number }> = []
    months.forEach((m, i) => {
      const v = m[key].value
      if (v === null) {
        if (run.length) out.push(run)
        run = []
      } else run.push({ i, v })
    })
    if (run.length) out.push(run)
    return out
  }

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-labelledby={`${id}-desc`}>
        <desc id={`${id}-desc`}>
          Monthly attendance, assignment marks and quiz scores as percentages. The table view lists every value.
        </desc>
        {[0, 25, 50, 75, 100].map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth="1" />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px]">
              {t}%
            </text>
          </g>
        ))}
        {months.map((m, i) => (
          <text key={m.month} x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted text-[11px]">
            {monthShort(m.month)}
          </text>
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} stroke="rgb(15 33 55 / 0.35)" strokeWidth="1" />}
        {SERIES.map((s) =>
          runs(s.key).map((run, r) => (
            <g key={`${s.key}-${r}`}>
              {run.length > 1 && (
                <polyline
                  points={run.map((p) => `${x(p.i)},${y(p.v)}`).join(' ')}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              {run.map((p) => (
                <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={hover === p.i ? 5 : 4} fill={s.color} stroke={SURFACE} strokeWidth="2" />
              ))}
            </g>
          )),
        )}
        {months.map((m, i) => (
          <rect
            key={m.month}
            x={PAD.left + step * i}
            y={PAD.top}
            width={step}
            height={innerH}
            fill="transparent"
            tabIndex={0}
            role="button"
            aria-label={`${monthLong(m.month)}: ${SERIES.map((s) => `${s.label} ${pct(m[s.key].value)}`).join(', ')}`}
            onPointerEnter={() => setHover(i)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            className="outline-none"
          />
        ))}
      </svg>
      {hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-1 z-10 flex min-w-[200px] flex-col gap-1.5 whitespace-nowrap border border-line bg-surface px-3 py-2.5 text-[12px] shadow-[0_6px_18px_rgb(15_33_55/0.12)]"
          style={{ left: `${Math.min(Math.max((x(hover) / W) * 100, 18), 70)}%`, transform: 'translateX(-50%)' }}
        >
          <span className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">{monthLong(months[hover].month)}</span>
          {SERIES.map((s) => {
            const f = months[hover][s.key]
            return (
              <span key={s.key} className="flex items-center gap-2">
                <svg width="12" height="6" aria-hidden>
                  <line x1="1" y1="3" x2="11" y2="3" stroke={s.color} strokeWidth="2" strokeLinecap="round" />
                </svg>
                <strong className="figures font-semibold text-fg">{f.value === null ? 'No records' : `${f.value}%`}</strong>
                <span className="text-muted">
                  {s.label}
                  {f.count ? ` · ${f.count}` : ''}
                </span>
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function LecturesChart({ months }: { months: MonthlyPointDTO[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const id = useId()
  const w = 320
  const innerW = w - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const step = innerW / months.length
  const max = Math.max(...months.map((m) => m.lecturesCompleted))
  const top = Math.max(4, Math.ceil(max / 4) * 4)
  const ticks = [0, top / 4, top / 2, (3 * top) / 4, top]
  const y = (v: number) => PAD.top + innerH - (v / top) * innerH
  const barW = Math.min(24, step * 0.55)
  const latest = months.length - 1
  const labelled = new Set([latest, months.findIndex((m) => m.lecturesCompleted === max && max > 0)])

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${w} ${H}`} className="block h-auto w-full" role="img" aria-labelledby={`${id}-desc`}>
        <desc id={`${id}-desc`}>Lectures marked complete each month. The table view lists every value.</desc>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={w - PAD.right} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth="1" />
            <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px]">
              {t}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const cx = PAD.left + step * i + step / 2
          const h = PAD.top + innerH - y(m.lecturesCompleted)
          const r = Math.min(4, h)
          const x0 = cx - barW / 2
          const base = PAD.top + innerH
          const path = h > 0 ? `M${x0},${base} V${base - h + r} Q${x0},${base - h} ${x0 + r},${base - h} H${x0 + barW - r} Q${x0 + barW},${base - h} ${x0 + barW},${base - h + r} V${base} Z` : ''
          return (
            <g key={m.month}>
              {path && <path d={path} fill={SERIES[0].color} opacity={hover === null || hover === i ? 1 : 0.55} />}
              {labelled.has(i) && m.lecturesCompleted > 0 && (
                <text x={cx} y={base - h - 6} textAnchor="middle" className="figures fill-fg text-[11px]">
                  {m.lecturesCompleted}
                </text>
              )}
              <text x={cx} y={H - 8} textAnchor="middle" className="fill-muted text-[11px]">
                {monthShort(m.month)}
              </text>
              <rect
                x={PAD.left + step * i}
                y={PAD.top}
                width={step}
                height={innerH}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={`${monthLong(m.month)}: ${m.lecturesCompleted} lectures completed`}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                className="outline-none"
              />
            </g>
          )
        })}
      </svg>
      {hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-1 z-10 flex flex-col gap-0.5 border border-line bg-surface px-3 py-2 text-[12px] shadow-[0_6px_18px_rgb(15_33_55/0.12)]"
          style={{ left: `${Math.min(Math.max(((PAD.left + step * hover + step / 2) / w) * 100, 25), 75)}%`, transform: 'translateX(-50%)' }}
        >
          <span className="text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">{monthLong(months[hover].month)}</span>
          <span>
            <strong className="figures font-semibold">{months[hover].lecturesCompleted}</strong> <span className="text-muted">lectures completed</span>
          </span>
        </div>
      )}
    </div>
  )
}

function ProgressTable({ months }: { months: MonthlyPointDTO[] }) {
  const cell = (f: { value: number | null; count: number }) => (f.value === null ? <span className="text-faint">No records</span> : <>{f.value}% <span className="text-muted">({f.count})</span></>)
  return (
    <div className="overflow-x-auto border border-line bg-surface">
      <table className="w-full min-w-[560px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-line text-[11px] tracking-[0.1em] text-muted uppercase">
            <th className="px-4 py-2.5 font-semibold">Month</th>
            <th className="px-4 py-2.5 text-right font-semibold">Attendance</th>
            <th className="px-4 py-2.5 text-right font-semibold">Assignment marks</th>
            <th className="px-4 py-2.5 text-right font-semibold">Quiz scores</th>
            <th className="px-4 py-2.5 text-right font-semibold">Lectures completed</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month} className="border-b border-line last:border-0">
              <th scope="row" className="px-4 py-2.5 font-medium">
                {monthLong(m.month)}
              </th>
              <td className="figures px-4 py-2.5 text-right">{cell(m.attendance)}</td>
              <td className="figures px-4 py-2.5 text-right">{cell(m.assignments)}</td>
              <td className="figures px-4 py-2.5 text-right">{cell(m.quizzes)}</td>
              <td className="figures px-4 py-2.5 text-right">{m.lecturesCompleted}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-line px-4 py-2 text-[11.5px] text-muted">Brackets show how many records each average is built from.</p>
    </div>
  )
}
