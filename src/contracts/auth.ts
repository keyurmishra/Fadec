/*
  Identity, session and workspace contracts.

  FADEC decisions encoded here:
  - Three working roles: ACADEMY_ADMIN, TEACHER and STUDENT. SUPPORT and
    SUPER_ADMIN stay reserved and nothing grants them.
  - Accounts are admin-controlled: there is no self-registration. An admin
    creates the account and hands the person a one-time set-up link, where they
    choose their own password. Reset links work the same way until an email
    provider is approved.
  - A user may hold several roles at once, so the session carries an
    activeWorkspace rather than a single role (frontend PRD §3). Every route
    still checks the role it needs, whatever workspace is active.
*/
import type { AuditStamp, Id, IsoDateTime } from './common'
import type { LinkEmailDTO } from './email'

export type Role = 'STUDENT' | 'TEACHER' | 'ACADEMY_ADMIN' | 'SUPPORT' | 'SUPER_ADMIN'

/** Roles a user can actually enter a workspace as, in this phase. */
export type WorkspaceRole = 'ACADEMY_ADMIN' | 'TEACHER' | 'STUDENT'

/** Roles an admin can grant. */
export type AssignableRole = WorkspaceRole

export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED'

export type UserDTO = AuditStamp & {
  id: Id
  email: string
  /** Display name; may be empty until the user sets it. */
  name: string
  status: AccountStatus
  emailVerifiedAt: IsoDateTime | null
  roles: Role[]
}

/** One signed-in device. Revoking is per-session (IAM-05). */
export type SessionDeviceDTO = {
  id: Id
  /** Browser and system, read from the User-Agent at sign-in. Location is not tracked. */
  deviceLabel: string
  lastActiveAt: IsoDateTime
  createdAt: IsoDateTime
  isCurrent: boolean
}

/**
 * The authenticated session (GET /api/auth/session, and the body of a
 * successful sign-in). `activeWorkspace` is client-selectable between the roles
 * the user actually holds; the server re-checks it on every switch.
 */
export type UserSessionDTO = {
  user: UserDTO
  /** Workspaces this account may enter right now. */
  availableWorkspaces: WorkspaceRole[]
  activeWorkspace: WorkspaceRole
  /** Present only when the account holds the TEACHER role and is linked to a teacher profile. */
  teacherProfileId: Id | null
  /** Present only when the account holds the STUDENT role and is linked to a student record. */
  studentProfileId: Id | null
  /** When this session ends if it stays active (absolute limit). */
  expiresAt: IsoDateTime
}

/** POST /api/auth/signin. Wrong email and wrong password get the same 401. */
export type LoginRequestDTO = {
  email: string
  password: string
}

/** POST /api/auth/workspace. */
export type SwitchWorkspaceRequestDTO = { workspace: WorkspaceRole }

/** POST /api/auth/password: a signed-in user changes their own password. Other sessions end. */
export type ChangePasswordRequestDTO = {
  currentPassword: string
  newPassword: string
}

export type PasswordLinkPurpose = 'SET_UP' | 'RESET'

/**
 * A one-time link an admin hands to a person. The token is in the URL
 * fragment, so it never reaches a server log. Shown once: only its hash is stored.
 */
export type PasswordLinkDTO = {
  url: string
  purpose: PasswordLinkPurpose
  expiresAt: IsoDateTime
}

/** GET /api/auth/password-link?token=…: what the set-password page shows before the person types. */
export type PasswordLinkInfoDTO = {
  email: string
  name: string
  purpose: PasswordLinkPurpose
  expiresAt: IsoDateTime
}

/** POST /api/auth/password-link. Every session of the account ends. */
export type SetPasswordRequestDTO = {
  token: string
  password: string
}

/* ------------------------------ administration ------------------------------ */

/** Profile fields needed when an account is given the STUDENT role and has no student record yet. */
export type StudentProfileInputDTO = { studentNo: string; cohort: string }

/** Profile fields needed when an account is given the TEACHER role and has no teacher profile yet. */
export type TeacherProfileInputDTO = { department: string; headline: string }

/** One account as the admin Accounts screen lists it. */
export type AdminAccountDTO = UserDTO & {
  /** False until the person has used their set-up link. */
  hasPassword: boolean
  activeSessions: number
  lastSignInAt: IsoDateTime | null
  teacherProfileId: Id | null
  studentProfileId: Id | null
  /** The student number, when a student record is linked. */
  studentNo: string | null
}

/**
 * POST /api/admin/accounts. A teacher or student record with the same email is
 * linked instead of duplicated; otherwise the matching profile fields are required.
 */
export type CreateAccountRequestDTO = {
  email: string
  name: string
  roles: AssignableRole[]
  student?: StudentProfileInputDTO
  teacher?: TeacherProfileInputDTO
}

export type CreateAccountResultDTO = {
  account: AdminAccountDTO
  /** The set-up link for the new person. Shown once. */
  link: PasswordLinkDTO
  /** Whether the link was also emailed to them (M9). */
  email: LinkEmailDTO | null
}

/** PATCH /api/admin/accounts/:id. Suspending ends every session of the account. */
export type UpdateAccountRequestDTO = {
  name?: string
  status?: 'ACTIVE' | 'SUSPENDED'
  roles?: AssignableRole[]
  student?: StudentProfileInputDTO
  teacher?: TeacherProfileInputDTO
}

export type AdminActionKind =
  | 'ACCOUNT_CREATED'
  | 'ACCOUNT_UPDATED'
  | 'ACCOUNT_SUSPENDED'
  | 'ACCOUNT_REACTIVATED'
  | 'ROLES_CHANGED'
  | 'PASSWORD_LINK_CREATED'
  | 'SESSIONS_REVOKED'
  | 'COURSE_CREATED'
  | 'COURSE_UPDATED'
  | 'COURSE_REASSIGNED'
  | 'COURSE_ARCHIVED'
  | 'COURSE_RESTORED'
  | 'STUDENTS_ENROLLED'
  | 'STUDENT_WITHDRAWN'
  | 'ATTENDANCE_CORRECTED'
  | 'ANNOUNCEMENT_PUBLISHED'
  | 'ANNOUNCEMENT_WITHDRAWN'
  | 'FILES_PURGED'

/** One row of the admin audit log. */
export type AdminActionDTO = {
  id: Id
  at: IsoDateTime
  action: AdminActionKind
  actorEmail: string
  targetEmail: string | null
  /** The course a course or enrolment action was about. */
  targetCourse: string | null
  detail: string
}
