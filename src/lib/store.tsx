import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import { EMPTY_DRAFT, type ApplicationDraft } from '../shared/validation'

/*
  What this device remembers for the public site, under one key: the
  application draft, the events this browser saved a place at, shortlisted
  courses and ticked items. Submitted applications, RSVPs and newsletter
  sign-ups are stored by the Worker for the academy (M3), not here: an
  `applications` list left by an earlier version is dropped on the next save.

  Who is signed in is never kept here. Sessions are HttpOnly cookies the
  browser cannot read, and every portal asks the Worker (GET /api/auth/session
  or its /me route) instead. A `session` left behind by the old demo sign-in is
  dropped on the next save.
*/

export type Rsvp = { ref: string; event: string; name: string; email: string }

type State = {
  draft: ApplicationDraft
  draftStep: number
  rsvps: Rsvp[]
  shortlist: string[]
  done: string[]
}

const KEY = 'fadec:v2'
const LEGACY_KEY = 'fadec:v1'
const EMPTY: State = { draft: EMPTY_DRAFT, draftStep: 0, rsvps: [], shortlist: [], done: [] }

const arr = <T,>(v: unknown, fallback: T[] = []): T[] => (Array.isArray(v) ? (v as T[]) : fallback)

type StoredState = Partial<State>

function load(): State {
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY)
    if (!raw) return EMPTY
    const p = JSON.parse(raw) as StoredState
    return {
      draft: { ...EMPTY_DRAFT, ...(p.draft ?? {}) },
      draftStep: typeof p.draftStep === 'number' ? Math.min(4, Math.max(0, p.draftStep)) : 0,
      rsvps: arr(p.rsvps),
      shortlist: arr(p.shortlist),
      done: arr(p.done),
    }
  } catch {
    return EMPTY
  }
}

type Store = State & {
  updateDraft: (patch: Partial<ApplicationDraft>, step?: number) => void
  /** Called once the Worker has stored the application: starts the next draft afresh. */
  clearDraft: () => void
  addRsvp: (r: Rsvp) => void
  toggleShortlist: (slug: string) => void
  toggleDone: (id: string) => void
}

const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(load)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state))
    } catch {
      /* storage blocked or full: keep working in memory */
    }
  }, [state])

  const updateDraft = useCallback(
    (patch: Partial<ApplicationDraft>, step?: number) => setState((s) => ({ ...s, draft: { ...s.draft, ...patch }, draftStep: step ?? s.draftStep })),
    [],
  )
  const clearDraft = useCallback(() => setState((s) => ({ ...s, draft: EMPTY_DRAFT, draftStep: 0 })), [])
  const addRsvp = useCallback((r: Rsvp) => setState((s) => ({ ...s, rsvps: [...s.rsvps.filter((x) => x.event !== r.event), r] })), [])
  const toggleShortlist = useCallback(
    (slug: string) => setState((s) => ({ ...s, shortlist: s.shortlist.includes(slug) ? s.shortlist.filter((x) => x !== slug) : [...s.shortlist, slug] })),
    [],
  )
  const toggleDone = useCallback((id: string) => setState((s) => ({ ...s, done: s.done.includes(id) ? s.done.filter((x) => x !== id) : [...s.done, id] })), [])

  const value = useMemo(
    () => ({ ...state, updateDraft, clearDraft, addRsvp, toggleShortlist, toggleDone }),
    [state, updateDraft, clearDraft, addRsvp, toggleShortlist, toggleDone],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useStore() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useStore outside StoreProvider')
  return v
}
