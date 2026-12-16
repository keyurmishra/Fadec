/*
  What FADEC emails, to whom, and what it says (M9).

  Each function returns outbox statements, so the caller can write them in the
  same batch as the change that causes them. Recipients are always read from
  D1 here, never taken from the request, and only ACTIVE accounts receive
  anything. Announcement and marks emails respect the person's preferences.
  Password links and application decisions always send.

  The wording is plain and promises nothing the academy has not decided: no
  dates, fees or next steps are invented.
*/
import type { PasswordLinkDTO } from '../contracts/auth'
import type { EmailMode, EmailPreferencesDTO } from '../contracts/email'
import type { ApplicationStatus } from '../contracts/admissions'
import { emailStatement } from './email'
import { query, queryOne, type Db } from '../teacher/sql'

const SIGN_OFF = 'FADEC academy office'
const prefsLine = (origin: string) => `You can turn these emails off on your account page: ${origin}/account`

/* ----------------------------- preferences ----------------------------- */

export async function preferencesOf(db: Db, userId: string): Promise<EmailPreferencesDTO> {
  const row = await queryOne<{ announcements: number; marks: number }>(db, `SELECT announcements, marks FROM email_preferences WHERE user_id = ?1`, userId)
  return { announcements: row ? !!row.announcements : true, marks: row ? !!row.marks : true }
}

export async function savePreferences(db: Db, userId: string, prefs: EmailPreferencesDTO, now = Date.now()): Promise<EmailPreferencesDTO> {
  await db
    .prepare(
      `INSERT INTO email_preferences (user_id, announcements, marks, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(user_id) DO UPDATE SET announcements = excluded.announcements, marks = excluded.marks, updated_at = excluded.updated_at`,
    )
    .bind(userId, prefs.announcements ? 1 : 0, prefs.marks ? 1 : 0, new Date(now).toISOString())
    .run()
  return preferencesOf(db, userId)
}

/* ---------------------------- password links --------------------------- */

export function passwordLinkEmail(db: Db, mode: EmailMode, user: { id: string; email: string; name: string }, link: PasswordLinkDTO, linkId: string, now = Date.now()) {
  const setUp = link.purpose === 'SET_UP'
  const until = new Date(link.expiresAt).toUTCString().replace(' GMT', ' UTC')
  return emailStatement(
    db,
    mode,
    {
      kind: 'PASSWORD_LINK',
      dedupeKey: `password-link:${linkId}`,
      to: user.email,
      userId: user.id,
      subject: setUp ? 'Set your FADEC password' : 'Reset your FADEC password',
      body: [
        `Hello ${user.name},`,
        setUp
          ? 'An account has been created for you on the FADEC academy portal. Choose your password with this link:'
          : 'Someone asked to reset the password of your FADEC account. Choose a new password with this link:',
        link.url,
        `The link works once and expires on ${until}.`,
        setUp ? 'If you were not expecting this, you can ignore this email.' : 'If you did not ask for this, ignore this email: your password stays the same.',
        SIGN_OFF,
      ].join('\n\n'),
      sensitive: true,
      expiresAt: link.expiresAt,
    },
    now,
  )
}

/* ----------------------------- announcements --------------------------- */

type Recipient = { user_id: string; email: string; name: string }

/**
 * Everyone a just-published announcement reaches, by email: the same audience
 * the portal uses (see announcements.ts), minus anyone who turned these off.
 */
export async function announcementEmails(
  db: Db,
  mode: EmailMode,
  announcement: { id: string; scope: 'COURSE' | 'ACADEMY'; include_teachers: number; title: string; body: string; author: string },
  origin: string,
  now = Date.now(),
): Promise<D1PreparedStatement[]> {
  const optedIn = `NOT EXISTS (SELECT 1 FROM email_preferences p WHERE p.user_id = u.id AND p.announcements = 0)`
  const students =
    announcement.scope === 'ACADEMY'
      ? await query<Recipient>(
          db,
          `SELECT DISTINCT u.id AS user_id, u.email, u.name FROM students s JOIN users u ON u.id = s.user_id
            WHERE u.status = 'ACTIVE' AND ${optedIn}
              AND s.id IN (SELECT e.student_id FROM course_enrolments e JOIN courses c ON c.id = e.course_id WHERE e.status = 'ACTIVE' AND c.status = 'PUBLISHED')`,
        )
      : await query<Recipient>(
          db,
          `SELECT DISTINCT u.id AS user_id, u.email, u.name FROM students s JOIN users u ON u.id = s.user_id
            WHERE u.status = 'ACTIVE' AND ${optedIn}
              AND s.id IN (SELECT e.student_id FROM course_enrolments e JOIN courses c ON c.id = e.course_id
                             JOIN announcement_courses ac ON ac.course_id = e.course_id
                            WHERE ac.announcement_id = ?1 AND e.status = 'ACTIVE' AND c.status = 'PUBLISHED')`,
          announcement.id,
        )
  const teachers =
    announcement.scope === 'ACADEMY' && announcement.include_teachers
      ? await query<Recipient>(
          db,
          `SELECT u.id AS user_id, u.email, u.name FROM teachers t JOIN users u ON u.id = t.user_id WHERE u.status = 'ACTIVE' AND ${optedIn}`,
        )
      : []

  const seen = new Set<string>()
  const statements: D1PreparedStatement[] = []
  for (const [who, path] of [
    ...students.map((r) => [r, '/learn/announcements'] as const),
    ...teachers.map((r) => [r, '/teach/announcements'] as const),
  ]) {
    if (seen.has(who.user_id)) continue
    seen.add(who.user_id)
    statements.push(
      emailStatement(
        db,
        mode,
        {
          kind: 'ANNOUNCEMENT',
          dedupeKey: `announcement:${announcement.id}:${who.user_id}`,
          to: who.email,
          userId: who.user_id,
          subject: `New announcement: ${announcement.title}`,
          body: [`Hello ${who.name},`, `${announcement.author} posted an announcement.`, announcement.title, announcement.body, `Read it in the portal: ${origin}${path}`, prefsLine(origin)].join('\n\n'),
        },
        now,
      ),
    )
  }
  return statements
}

/* ------------------------------ marks ---------------------------------- */

/** The student whose mark was just released, unless they turned these emails off. The mark itself stays in the portal. */
export async function markReturnedEmail(db: Db, mode: EmailMode, submissionId: string, origin: string, now = Date.now()): Promise<D1PreparedStatement[]> {
  const row = await queryOne<{ user_id: string; email: string; name: string; assignment_id: string; assignment: string; course: string; published_at: string; off: number }>(
    db,
    `SELECT u.id AS user_id, u.email, u.name, a.id AS assignment_id, a.title AS assignment, c.title AS course, sub.published_at,
            EXISTS (SELECT 1 FROM email_preferences p WHERE p.user_id = u.id AND p.marks = 0) AS off
       FROM assignment_submissions sub
       JOIN assignments a ON a.id = sub.assignment_id
       JOIN courses c ON c.id = a.course_id
       JOIN students s ON s.id = sub.student_user_id
       JOIN users u ON u.id = s.user_id
      WHERE sub.id = ?1 AND sub.published_at IS NOT NULL AND u.status = 'ACTIVE'`,
    submissionId,
  )
  if (!row || row.off) return []
  return [
    emailStatement(
      db,
      mode,
      {
        kind: 'MARK_RETURNED',
        // A mark withdrawn, corrected and released again is a new email.
        dedupeKey: `mark:${submissionId}:${row.published_at}`,
        to: row.email,
        userId: row.user_id,
        subject: `Your mark for ${row.assignment} is ready`,
        body: [
          `Hello ${row.name},`,
          `Your teacher has returned your mark and feedback for “${row.assignment}” in ${row.course}.`,
          `See it in the portal: ${origin}/learn/assignments/${row.assignment_id}`,
          prefsLine(origin),
        ].join('\n\n'),
      },
      now,
    ),
  ]
}

/* ------------------------- application decisions ----------------------- */

export function applicationDecisionEmail(
  db: Db,
  mode: EmailMode,
  application: { id: string; ref: string; first_name: string; email: string; programmeTitle: string },
  decision: Extract<ApplicationStatus, 'ACCEPTED' | 'REJECTED'>,
  eventId: string,
  now = Date.now(),
) {
  const accepted = decision === 'ACCEPTED'
  return emailStatement(
    db,
    mode,
    {
      kind: 'APPLICATION_DECISION',
      dedupeKey: `application:${application.id}:${eventId}`,
      to: application.email,
      userId: null,
      subject: accepted ? `Your FADEC application ${application.ref} has been accepted` : `Your FADEC application ${application.ref}`,
      body: [
        `Hello ${application.first_name},`,
        accepted
          ? `Your application to ${application.programmeTitle} (reference ${application.ref}) has been accepted. The academy office will contact you about the next steps, including your student account.`
          : `Thank you for applying to ${application.programmeTitle} (reference ${application.ref}). After review, the academy is not able to offer you a place on this intake.`,
        'If you have questions, reply through the contact details on the FADEC website, quoting your reference.',
        SIGN_OFF,
      ].join('\n\n'),
    },
    now,
  )
}

/* --------------------------------- test -------------------------------- */

export function testEmail(db: Db, mode: EmailMode, user: { id: string; email: string; name: string }, now = Date.now()) {
  return emailStatement(
    db,
    mode,
    {
      kind: 'TEST',
      dedupeKey: `test:${user.id}:${now}`,
      to: user.email,
      userId: user.id,
      subject: 'FADEC test email',
      body: [`Hello ${user.name},`, 'This is a test email from the FADEC academy portal. If you can read it, email is working in this environment.', SIGN_OFF].join('\n\n'),
    },
    now,
  )
}
