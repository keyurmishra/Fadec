/*
  Who is calling: the one place every route learns it.

  The `fadec_session` cookie names a server-side session; the session names an
  account; the account's roles and linked records decide what it may reach.
  A suspended account has no identity at all, even if a session somehow
  survived. The answer is cached per request, so a route that asks twice costs
  one lookup.

  Ids never come from the client: the studio's teacher and the portal's student
  are always the records linked to the signed-in account.
*/
import type { AssignableRole, UserSessionDTO, WorkspaceRole } from '../../contracts/auth'
import type { StudentIdentityDTO } from '../../contracts/learning'
import type { TeacherIdentityDTO } from '../../contracts/teaching'
import type { Env } from '../env'
import { profilesOf, rolesOf, studentForUser, teacherForUser, userById, userDTO, workspacesFor, type Profiles, type UserRow } from './accounts'
import { cookieValue, findSession, SESSION_COOKIE, type SessionRow } from './sessions'

export type Caller = {
  session: SessionRow
  user: UserRow
  roles: AssignableRole[]
  profiles: Profiles
  workspaces: WorkspaceRole[]
}

type RequestLike = { env: Env; req: { raw: Request; header: (name: string) => string | undefined } }

const cache = new WeakMap<Request, Promise<Caller | null>>()

async function resolve(c: RequestLike): Promise<Caller | null> {
  const token = cookieValue(c.req.header('cookie') ?? null, SESSION_COOKIE)
  if (!token) return null
  const session = await findSession(c.env.DB, token)
  if (!session) return null
  const user = await userById(c.env.DB, session.user_id)
  if (!user || user.status !== 'ACTIVE') return null
  const [roles, profiles] = await Promise.all([rolesOf(c.env.DB, user.id), profilesOf(c.env.DB, user.id)])
  return { session, user, roles, profiles, workspaces: workspacesFor(roles, profiles) }
}

export function callerFrom(c: RequestLike): Promise<Caller | null> {
  let pending = cache.get(c.req.raw)
  if (!pending) {
    pending = resolve(c)
    cache.set(c.req.raw, pending)
  }
  return pending
}

/** The teaching profile of a caller who holds the TEACHER role, or null. */
export async function teacherFrom(c: RequestLike): Promise<TeacherIdentityDTO | null> {
  const caller = await callerFrom(c)
  if (!caller || !caller.workspaces.includes('TEACHER')) return null
  return teacherForUser(c.env.DB, caller.user.id)
}

/** The student record of a caller who holds the STUDENT role, or null. */
export async function studentFrom(c: RequestLike): Promise<StudentIdentityDTO | null> {
  const caller = await callerFrom(c)
  if (!caller || !caller.workspaces.includes('STUDENT')) return null
  return studentForUser(c.env.DB, caller.user.id)
}

/** A caller who holds the ACADEMY_ADMIN role, or null. */
export async function adminFrom(c: RequestLike): Promise<Caller | null> {
  const caller = await callerFrom(c)
  return caller && caller.workspaces.includes('ACADEMY_ADMIN') ? caller : null
}

/**
 * The session as the browser sees it. When a role was removed after sign-in,
 * the stored workspace may no longer be open: the first open one stands in.
 */
export function sessionDTO(caller: Caller): UserSessionDTO {
  const active = caller.workspaces.includes(caller.session.active_workspace) ? caller.session.active_workspace : (caller.workspaces[0] ?? caller.session.active_workspace)
  return {
    user: userDTO(caller.user, caller.roles),
    availableWorkspaces: caller.workspaces,
    activeWorkspace: active,
    teacherProfileId: caller.workspaces.includes('TEACHER') ? caller.profiles.teacherId : null,
    studentProfileId: caller.workspaces.includes('STUDENT') ? caller.profiles.studentId : null,
    expiresAt: caller.session.expires_at,
  }
}
