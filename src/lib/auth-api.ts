/*
  The client for /api/auth and /api/admin, and where each workspace lands.

  Sessions are HttpOnly cookies, so the browser never holds an identity of its
  own: it asks GET /api/auth/session and renders from the answer.
*/
import type { WorkspaceRole } from '../contracts/auth'
import { createApiClient } from './api-client'

export const authApi = createApiClient({ expired: 'Your session has ended. Sign in again to continue.' })

export const SIGN_IN = '/signin'

/** Where each workspace opens. */
export const WORKSPACE_HOME: Record<WorkspaceRole, string> = {
  ACADEMY_ADMIN: '/admin/applications',
  TEACHER: '/teach/overview',
  STUDENT: '/learn/assignments',
}

export const WORKSPACE_LABEL: Record<WorkspaceRole, string> = {
  ACADEMY_ADMIN: 'Academy admin',
  TEACHER: 'Teaching studio',
  STUDENT: 'Student portal',
}

/** Ends this browser's session. The cookie is cleared even if the call fails. */
export async function signOut(): Promise<void> {
  await authApi.post('/api/auth/signout', {})
}
