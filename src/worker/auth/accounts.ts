/*
  Accounts: users, their roles, and the teaching profile or student record each
  is linked to. Everything the sign-in, session and admin routes read or write
  about a person goes through here.

  Teaching data keeps its own ids (`teachers.id`, `students.id`). An account
  reaches them through `user_id`, so linking an account changes nothing that
  courses, enrolments, submissions or attempts already reference.
*/
import type {
  AccountStatus,
  AdminAccountDTO,
  AdminActionDTO,
  AdminActionKind,
  AssignableRole,
  PasswordLinkDTO,
  PasswordLinkPurpose,
  Role,
  StudentProfileInputDTO,
  TeacherProfileInputDTO,
  UserDTO,
  WorkspaceRole,
} from '../../contracts/auth'
import type { EmailMode, LinkEmailDTO } from '../../contracts/email'
import type { StudentIdentityDTO } from '../../contracts/learning'
import type { TeacherIdentityDTO } from '../../contracts/teaching'
import { query, queryOne, type Db } from '../../teacher/sql'
import { newId, randomToken, sha256Hex } from './crypto'
import { passwordLinkEmail } from '../notifications'
import { revokeAllStatement } from './sessions'

export const ROLES: AssignableRole[] = ['ACADEMY_ADMIN', 'TEACHER', 'STUDENT']

export const SET_UP_LINK_TTL_MS = 72 * 60 * 60 * 1000
export const RESET_LINK_TTL_MS = 60 * 60 * 1000

export type UserRow = {
  id: string
  email: string
  name: string
  password_hash: string | null
  status: AccountStatus
  password_changed_at: string | null
  last_sign_in_at: string | null
  created_at: string
  updated_at: string
}

export type Profiles = { teacherId: string | null; studentId: string | null }

const iso = (ms: number) => new Date(ms).toISOString()

export const normaliseEmail = (email: string) => email.trim().toLowerCase()

const SELECT_USER = `SELECT id, email, name, password_hash, status, password_changed_at, last_sign_in_at, created_at, updated_at FROM users`

export const userByEmail = (db: Db, email: string) => queryOne<UserRow>(db, `${SELECT_USER} WHERE email = ?1`, normaliseEmail(email))
export const userById = (db: Db, id: string) => queryOne<UserRow>(db, `${SELECT_USER} WHERE id = ?1`, id)

export async function rolesOf(db: Db, userId: string): Promise<AssignableRole[]> {
  const rows = await query<{ role: AssignableRole }>(db, `SELECT role FROM user_roles WHERE user_id = ?1`, userId)
  const held = new Set(rows.map((r) => r.role))
  return ROLES.filter((role) => held.has(role))
}

export async function profilesOf(db: Db, userId: string): Promise<Profiles> {
  const row = await queryOne<{ teacher_id: string | null; student_id: string | null }>(
    db,
    `SELECT (SELECT id FROM teachers WHERE user_id = ?1) AS teacher_id, (SELECT id FROM students WHERE user_id = ?1) AS student_id`,
    userId,
  )
  return { teacherId: row?.teacher_id ?? null, studentId: row?.student_id ?? null }
}

/**
 * Workspaces the account can enter: a role counts only with the record it
 * needs, so a TEACHER role without a teaching profile opens nothing. Admin first,
 * then teaching, then the student portal: the first is where sign-in lands.
 */
export function workspacesFor(roles: AssignableRole[], profiles: Profiles): WorkspaceRole[] {
  return ROLES.filter((role) => roles.includes(role) && (role === 'ACADEMY_ADMIN' || (role === 'TEACHER' ? profiles.teacherId : profiles.studentId)))
}

export const userDTO = (row: UserRow, roles: Role[]): UserDTO => ({
  id: row.id,
  email: row.email,
  name: row.name,
  status: row.status,
  emailVerifiedAt: null,
  roles,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

/* ------------------------------ linked records ------------------------------ */

type TeacherRow = { id: string; name: string; email: string; department: string; headline: string; avatar_url: string | null }

export async function teacherForUser(db: Db, userId: string): Promise<TeacherIdentityDTO | null> {
  const row = await queryOne<TeacherRow>(db, `SELECT id, name, email, department, headline, avatar_url FROM teachers WHERE user_id = ?1`, userId)
  return row && { teacherId: row.id, name: row.name, email: row.email, department: row.department, headline: row.headline, avatarUrl: row.avatar_url }
}

export async function studentForUser(db: Db, userId: string): Promise<StudentIdentityDTO | null> {
  const row = await queryOne<{ id: string; student_no: string | null; name: string; email: string; cohort: string }>(
    db,
    `SELECT id, student_no, name, email, cohort FROM students WHERE user_id = ?1`,
    userId,
  )
  return row && { id: row.id, studentNo: row.student_no ?? '', name: row.name, email: row.email, cohort: row.cohort }
}

/* ------------------------------ password links ------------------------------ */

/** What the admin is told about the emailed copy of a link. */
export const linkEmail = (mode: EmailMode, to: string): LinkEmailDTO => ({ status: mode === 'OFF' ? 'NOT_SENT' : 'QUEUED', to })

export type LinkRow = { id: string; user_id: string; purpose: PasswordLinkPurpose; expires_at: string }

/**
 * Statements that issue a new one-time link and retire any earlier unused link
 * of the account, plus the link itself. The token appears only in the returned
 * URL, after `#`, so browsers never send it to a server or put it in a log.
 */
export async function passwordLinkStatements(db: Db, userId: string, purpose: PasswordLinkPurpose, createdBy: string | null, origin: string, now = Date.now()) {
  const token = randomToken()
  const expiresAt = now + (purpose === 'SET_UP' ? SET_UP_LINK_TTL_MS : RESET_LINK_TTL_MS)
  const id = newId('pwl')
  const statements = [
    db.prepare(`UPDATE password_links SET expires_at = ?2 WHERE user_id = ?1 AND used_at IS NULL AND expires_at > ?2`).bind(userId, iso(now)),
    db
      .prepare(`INSERT INTO password_links (id, token_hash, user_id, purpose, created_by, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
      .bind(id, await sha256Hex(token), userId, purpose, createdBy, iso(now), iso(expiresAt)),
  ]
  const link: PasswordLinkDTO = { url: `${origin}/account/password#token=${token}`, purpose, expiresAt: iso(expiresAt) }
  return { id, statements, link }
}

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/

/** The usable link the token names: unused, unexpired, for an active account. Anything else is null. */
export async function findPasswordLink(db: Db, token: string, now = Date.now()): Promise<(LinkRow & { email: string; name: string }) | null> {
  if (!TOKEN_SHAPE.test(token)) return null
  return queryOne(
    db,
    `SELECT l.id, l.user_id, l.purpose, l.expires_at, u.email, u.name
       FROM password_links l JOIN users u ON u.id = l.user_id
      WHERE l.token_hash = ?1 AND l.used_at IS NULL AND l.expires_at > ?2 AND u.status = 'ACTIVE'`,
    await sha256Hex(token),
    iso(now),
  )
}

/** Set the password, use up the link, and end every session the account had, in one batch. */
export async function usePasswordLink(db: Db, link: LinkRow, passwordHash: string, now = Date.now()): Promise<boolean> {
  const results = await db.batch([
    db.prepare(`UPDATE password_links SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL`).bind(link.id, iso(now)),
    // Only when the line above used the link up just now: a second, racing use of the same link changes nothing.
    db
      .prepare(`UPDATE users SET password_hash = ?2, password_changed_at = ?3, updated_at = ?3 WHERE id = ?1 AND EXISTS (SELECT 1 FROM password_links WHERE id = ?4 AND used_at = ?3)`)
      .bind(link.user_id, passwordHash, iso(now), link.id),
    revokeAllStatement(db, link.user_id, now),
  ])
  return (results[1].meta.changes ?? 0) === 1
}

/* --------------------------------- admin ---------------------------------- */

type AccountRow = UserRow & {
  roles: string | null
  teacher_id: string | null
  student_id: string | null
  student_no: string | null
  active_sessions: number
}

const SELECT_ACCOUNTS = `
  SELECT u.id, u.email, u.name, u.password_hash, u.status, u.password_changed_at, u.last_sign_in_at, u.created_at, u.updated_at,
         (SELECT group_concat(role) FROM user_roles r WHERE r.user_id = u.id) AS roles,
         (SELECT id FROM teachers t WHERE t.user_id = u.id) AS teacher_id,
         (SELECT id FROM students s WHERE s.user_id = u.id) AS student_id,
         (SELECT student_no FROM students s WHERE s.user_id = u.id) AS student_no,
         (SELECT COUNT(*) FROM sessions x WHERE x.user_id = u.id AND x.revoked_at IS NULL AND x.expires_at > ?1 AND x.last_seen_at > ?2) AS active_sessions
    FROM users u`

const accountDTO = (row: AccountRow): AdminAccountDTO => {
  const held = new Set((row.roles ?? '').split(',').filter(Boolean))
  return {
    ...userDTO(row, ROLES.filter((r) => held.has(r))),
    hasPassword: row.password_hash !== null,
    activeSessions: row.active_sessions,
    lastSignInAt: row.last_sign_in_at,
    teacherProfileId: row.teacher_id,
    studentProfileId: row.student_id,
    studentNo: row.student_no,
  }
}

const sessionWindow = (now: number) => [iso(now), iso(now - 2 * 60 * 60 * 1000)] as const

export async function listAccounts(db: Db, now = Date.now()): Promise<AdminAccountDTO[]> {
  const rows = await query<AccountRow>(db, `${SELECT_ACCOUNTS} ORDER BY u.name COLLATE NOCASE, u.email`, ...sessionWindow(now))
  return rows.map(accountDTO)
}

export async function accountById(db: Db, id: string, now = Date.now()): Promise<AdminAccountDTO | null> {
  const row = await queryOne<AccountRow>(db, `${SELECT_ACCOUNTS} WHERE u.id = ?3`, ...sessionWindow(now), id)
  return row && accountDTO(row)
}

export const auditStatement = (db: Db, actorId: string, action: AdminActionKind, targetId: string | null, detail: string, now = Date.now(), courseId: string | null = null) =>
  db
    .prepare(`INSERT INTO admin_actions (id, at, actor_user_id, action, target_user_id, detail, target_course_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
    .bind(newId('act'), iso(now), actorId, action, targetId, detail.slice(0, 500), courseId)

export async function adminActions(db: Db, limit = 100): Promise<AdminActionDTO[]> {
  return query<AdminActionDTO>(
    db,
    `SELECT a.id, a.at, a.action, actor.email AS actorEmail, target.email AS targetEmail, course.title AS targetCourse, a.detail
       FROM admin_actions a JOIN users actor ON actor.id = a.actor_user_id LEFT JOIN users target ON target.id = a.target_user_id
       LEFT JOIN courses course ON course.id = a.target_course_id
      ORDER BY a.at DESC, a.id DESC LIMIT ?1`,
    limit,
  )
}

export type ProfileProblem = { field: 'teacher.department' | 'teacher.headline' | 'student.studentNo' | 'student.cohort'; message: string }

/**
 * Statements that give an account the records its roles need. An existing
 * record with the same email and no account is linked rather than duplicated;
 * otherwise a new one is created from the supplied fields, which must then be
 * present. Records are never unlinked or deleted when a role is removed: the
 * teaching history stays where it is.
 */
export async function profileStatements(
  db: Db,
  user: { id: string; email: string; name: string },
  roles: AssignableRole[],
  input: { teacher?: TeacherProfileInputDTO; student?: StudentProfileInputDTO },
  now = Date.now(),
): Promise<{ statements: D1PreparedStatement[]; problems: ProfileProblem[] }> {
  const statements: D1PreparedStatement[] = []
  const problems: ProfileProblem[] = []
  const current = await profilesOf(db, user.id)

  if (roles.includes('TEACHER') && !current.teacherId) {
    const existing = await queryOne<{ id: string; user_id: string | null }>(db, `SELECT id, user_id FROM teachers WHERE lower(email) = ?1`, user.email)
    if (existing && !existing.user_id) {
      statements.push(db.prepare(`UPDATE teachers SET user_id = ?2 WHERE id = ?1 AND user_id IS NULL`).bind(existing.id, user.id))
    } else {
      const department = input.teacher?.department?.trim() ?? ''
      const headline = input.teacher?.headline?.trim() ?? ''
      if (!department) problems.push({ field: 'teacher.department', message: 'Enter the teacher’s department.' })
      if (!headline) problems.push({ field: 'teacher.headline', message: 'Enter a one-line role, e.g. Ground school instructor.' })
      if (department && headline) {
        statements.push(
          db
            .prepare(`INSERT INTO teachers (id, name, email, department, headline, avatar_url, user_id) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6)`)
            .bind(newId('tch'), user.name, user.email, department.slice(0, 80), headline.slice(0, 120), user.id),
        )
      }
    }
  }

  if (roles.includes('STUDENT') && !current.studentId) {
    const existing = await queryOne<{ id: string; user_id: string | null }>(db, `SELECT id, user_id FROM students WHERE lower(email) = ?1`, user.email)
    if (existing && !existing.user_id) {
      statements.push(db.prepare(`UPDATE students SET user_id = ?2 WHERE id = ?1 AND user_id IS NULL`).bind(existing.id, user.id))
    } else {
      const studentNo = input.student?.studentNo?.trim().toUpperCase() ?? ''
      const cohort = input.student?.cohort?.trim() ?? ''
      if (!/^[A-Z]{2,4}-\d{2}-\d{5}$/.test(studentNo)) problems.push({ field: 'student.studentNo', message: 'Student numbers look like PPL-26-00001.' })
      else if (await queryOne(db, `SELECT 1 FROM students WHERE student_no = ?1`, studentNo)) problems.push({ field: 'student.studentNo', message: 'That student number is already in use.' })
      if (!cohort) problems.push({ field: 'student.cohort', message: 'Enter the cohort, e.g. PPL 2026-A.' })
      if (!problems.some((p) => p.field.startsWith('student.'))) {
        statements.push(
          db
            .prepare(`INSERT INTO students (id, student_no, name, email, cohort, created_at, user_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
            .bind(newId('stu'), studentNo, user.name, user.email, cohort.slice(0, 60), iso(now), user.id),
        )
      }
    }
  }

  return { statements, problems }
}

/** Statements that make the account hold exactly `roles`. A role it already holds keeps its original grant. */
export function roleStatements(db: Db, userId: string, roles: AssignableRole[], grantedBy: string | null, now = Date.now()): D1PreparedStatement[] {
  const removed = ROLES.filter((role) => !roles.includes(role))
  return [
    ...removed.map((role) => db.prepare(`DELETE FROM user_roles WHERE user_id = ?1 AND role = ?2`).bind(userId, role)),
    ...roles.map((role) =>
      db.prepare(`INSERT OR IGNORE INTO user_roles (user_id, role, granted_at, granted_by) VALUES (?1, ?2, ?3, ?4)`).bind(userId, role, iso(now), grantedBy),
    ),
  ]
}

const describeRoles = (roles: AssignableRole[]) => (roles.length ? roles.join(', ') : 'no roles')

/**
 * Creates an account with its roles, profiles and a set-up link, and writes
 * the audit rows, all in one batch together with `extra` (statements a caller
 * needs to commit with it, such as linking an application). Profile problems
 * come back unwritten. The email must already be checked as free.
 */
export async function createAccount(
  db: Db,
  actorId: string,
  input: { email: string; name: string; roles: AssignableRole[]; teacher?: TeacherProfileInputDTO; student?: StudentProfileInputDTO },
  origin: string,
  extra: (userId: string) => D1PreparedStatement[] = () => [],
  now = Date.now(),
  /** This environment's email mode: the set-up link is also emailed (kept as skipped when email is off). */
  mail: EmailMode | null = null,
): Promise<{ ok: false; problems: ProfileProblem[] } | { ok: true; account: AdminAccountDTO; link: PasswordLinkDTO; email: LinkEmailDTO | null }> {
  const user = { id: newId('usr'), email: normaliseEmail(input.email), name: input.name }
  const profiles = await profileStatements(db, user, input.roles, { teacher: input.teacher, student: input.student }, now)
  if (profiles.problems.length) return { ok: false, problems: profiles.problems }
  const link = await passwordLinkStatements(db, user.id, 'SET_UP', actorId, origin, now)
  await db.batch([
    db.prepare(`INSERT INTO users (id, email, name, status, created_at, updated_at) VALUES (?1, ?2, ?3, 'ACTIVE', ?4, ?4)`).bind(user.id, user.email, user.name, iso(now)),
    ...roleStatements(db, user.id, input.roles, actorId, now),
    ...profiles.statements,
    ...link.statements,
    ...extra(user.id),
    auditStatement(db, actorId, 'ACCOUNT_CREATED', user.id, `Roles: ${describeRoles(input.roles)}`, now),
    auditStatement(db, actorId, 'PASSWORD_LINK_CREATED', user.id, 'Set-up link', now + 1),
    ...(mail ? [passwordLinkEmail(db, mail, user, link.link, link.id, now)] : []),
  ])
  return { ok: true, account: (await accountById(db, user.id))!, link: link.link, email: mail ? linkEmail(mail, user.email) : null }
}
