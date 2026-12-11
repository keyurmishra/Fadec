import type { LectureProgressCountDTO } from '../../contracts/lectures'

/** "7 of 12 lectures completed", with a bar. The numbers come from the server. */
export function LectureProgress({ progress, compact }: { progress: LectureProgressCountDTO; compact?: boolean }) {
  const { completed, total } = progress
  const percent = total ? Math.round((completed / total) * 100) : 0
  const label = total ? `${completed} of ${total} lecture${total === 1 ? '' : 's'} completed` : 'No lectures published yet'
  return (
    <div className="flex flex-col gap-1.5">
      <span className={compact ? 'text-[12.5px] text-muted' : 'figures text-[13.5px] font-medium'}>{label}</span>
      {total > 0 && (
        <span
          className="block h-1.5 w-full overflow-hidden bg-[rgb(15_33_55/0.1)]"
          role="progressbar"
          aria-label="Lectures completed"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={completed}
        >
          <span className="block h-full bg-navy transition-[width] duration-300" style={{ width: `${percent}%` }} />
        </span>
      )}
    </div>
  )
}
