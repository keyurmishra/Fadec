/* Labels shared by every screen that shows class sessions and registers. */
import type { AttendanceStatus, ClassSessionDTO, RegisterState, SessionKind } from '../contracts/attendance'
import type { Tone } from '../components/ui'

export const SESSION_KIND_LABEL: Record<SessionKind, string> = {
  GROUND_SCHOOL: 'Ground school',
  BRIEFING: 'Briefing',
  SIMULATOR: 'Simulator',
  TUTORIAL: 'Tutorial',
}

export const ATTENDANCE_META: Record<AttendanceStatus, { label: string; tone: Tone }> = {
  PRESENT: { label: 'Present', tone: 'lime' },
  LATE: { label: 'Late', tone: 'amber' },
  ABSENT: { label: 'Absent', tone: 'danger' },
  EXCUSED: { label: 'Excused', tone: 'neutral' },
}

export const REGISTER_META: Record<RegisterState, { label: string; tone: Tone }> = {
  NOT_STARTED: { label: 'Upcoming', tone: 'neutral' },
  DUE: { label: 'Register due', tone: 'amber' },
  TAKEN: { label: 'Register taken', tone: 'lime' },
  LOCKED: { label: 'Closed to edits', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
}

/** A locked session that was taken reads differently from one that never was. */
export function registerBadge(s: Pick<ClassSessionDTO, 'registerState' | 'registerTakenAt'>): { label: string; tone: Tone } {
  if (s.registerState === 'LOCKED') return s.registerTakenAt ? { label: 'Register taken', tone: 'lime' } : { label: 'No register', tone: 'danger' }
  return REGISTER_META[s.registerState]
}

export const dayHeading = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
export const timeRange = (s: Pick<ClassSessionDTO, 'startsAt' | 'endsAt'>) => `${timeOf(s.startsAt)}–${timeOf(s.endsAt)}`
export const dateTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Sessions grouped by local calendar day, in order. */
export function byDay<T extends { startsAt: string }>(items: T[]): Array<{ day: string; items: T[] }> {
  const out: Array<{ day: string; items: T[] }> = []
  for (const item of items) {
    const day = new Date(item.startsAt).toDateString()
    const last = out.at(-1)
    if (last && last.day === day) last.items.push(item)
    else out.push({ day, items: [item] })
  }
  return out
}
