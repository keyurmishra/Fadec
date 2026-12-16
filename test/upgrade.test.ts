import { describe, expect, it } from 'vitest'

import { testDb } from './harness'
import { applyMigrations } from './migrations'

/*
  A database migrated to M1 (0001) and holding data upgrades to M2 (0002)
  without losing anything: the new columns start empty and nothing moves.
*/
describe('upgrading an M1 database', () => {
  it('keeps existing teachers and students and leaves them unlinked', async () => {
    const db = testDb()
    await applyMigrations(db, '0001_baseline.sql')
    await db.batch([
      db.prepare(`INSERT INTO teachers (id, name, email, department, headline) VALUES ('TCH-1', 'Ada', 'ada@example.com', 'Ground', 'Instructor')`),
      db.prepare(`INSERT INTO students (id, student_no, name, email, cohort, created_at) VALUES ('s-1', 'PPL-26-99999', 'Bo', 'bo@example.com', 'PPL', '2026-01-01T00:00:00.000Z')`),
    ])
    await applyMigrations(db)
    expect(await db.prepare(`SELECT id, user_id FROM teachers`).all()).toMatchObject({ results: [{ id: 'TCH-1', user_id: null }] })
    expect(await db.prepare(`SELECT id, student_no, user_id FROM students`).all()).toMatchObject({ results: [{ id: 's-1', student_no: 'PPL-26-99999', user_id: null }] })
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM applications`).first<{ n: number }>())!.n).toBe(0)
    // 0005 adds an empty video link column and the progress table.
    const lessonColumns = await db.prepare(`SELECT name FROM pragma_table_info('lessons')`).all<{ name: string }>()
    expect(lessonColumns.results.map((c) => c.name)).toContain('video_url')
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM lecture_progress`).first<{ n: number }>())!.n).toBe(0)
    const applied = await db.prepare(`SELECT name FROM d1_migrations ORDER BY id`).all<{ name: string }>()
    expect(applied.results.map((r) => r.name)).toEqual(['0001_baseline.sql', '0002_accounts.sql', '0003_admissions.sql', '0004_enrolment.sql', '0005_lecture_progress.sql', '0006_attendance.sql', '0007_announcements.sql', '0008_file_storage.sql', '0009_email.sql', '0010_quizzes_grading.sql'])
  })
})
