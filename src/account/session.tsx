import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'

import { Skeleton } from '../components/ui'
import type { UserSessionDTO, WorkspaceRole } from '../contracts/auth'
import { authApi, SIGN_IN } from '../lib/auth-api'

/*
  The signed-in session as the Worker reports it. There is no browser copy: the
  cookie is HttpOnly, so the guard asks GET /api/auth/session and renders from
  the answer. A 401 sends the person to sign-in, with a way back.

  This guard is a redirect, not the security boundary: every API route checks
  the session and the role again.
*/
type SessionContextValue = { session: UserSessionDTO; refresh: () => Promise<void> }

const SessionContext = createContext<SessionContextValue | null>(null)

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession must be used inside RequireSession')
  return value
}

type State = { status: 'pending' } | { status: 'ready'; session: UserSessionDTO } | { status: 'signed-out' }

/** Renders children for a signed-in caller, optionally only one who holds `workspace`. */
export function RequireSession({ workspace, children }: { workspace?: WorkspaceRole; children: ReactNode }) {
  const { pathname } = useLocation()
  const [state, setState] = useState<State>({ status: 'pending' })

  const load = useCallback(async () => {
    const res = await authApi.get<UserSessionDTO>('/api/auth/session')
    setState(res.ok ? { status: 'ready', session: res.data } : { status: 'signed-out' })
  }, [])

  useEffect(() => {
    load()
  }, [load])

  if (state.status === 'signed-out') return <Navigate to={`${SIGN_IN}?next=${encodeURIComponent(pathname)}`} replace />
  if (state.status === 'pending') {
    return (
      <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-3 px-5 py-10 md:px-8" role="status" aria-label="Checking your session">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-40" />
      </div>
    )
  }
  if (workspace && !state.session.availableWorkspaces.includes(workspace)) return <Navigate to="/account" replace />
  return <SessionContext.Provider value={{ session: state.session, refresh: load }}>{children}</SessionContext.Provider>
}
