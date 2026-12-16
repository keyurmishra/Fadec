import { describe, expect, it } from 'vitest'

import { MAX_FILE_BYTES } from '../src/contracts/files'
import { adminCookie, call, OTHER_TEACHER, studentCookie, teacherCookie, testDb, testFiles } from './harness'

/*
  M8: uploaded files. Teachers add files to their lectures, students download
  them from open lectures on courses they are on, and attach files to their
  own draft attempts. Types are checked from the bytes. Removing hides a file
  at once; the office purges the bytes later. Anything out of reach is 404.
*/
const LECTURE = 'les-crs-ppl-1-1-1'
const DRAFT_LECTURE = 'les-crs-ppl-2-2-4'
const LILY = { email: 'lily.zhang@fadec.example', password: 'fadec-demo-2026' } // crs-mcc only
const DAY = 864e5

const enc = new TextEncoder()
const pdf = (text = 'Mass and balance worksheet'): Uint8Array<ArrayBuffer> => enc.encode(`%PDF-1.7\n% ${text}\n%%EOF\n`) as Uint8Array<ArrayBuffer>
const png = (): Uint8Array<ArrayBuffer> => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const form = (name: string, bytes: Uint8Array<ArrayBuffer>) => {
  const f = new FormData()
  f.append('file', new File([bytes], name))
  return f
}

const upload = async (lectureId: string, name: string, bytes: Uint8Array<ArrayBuffer>, cookie?: string, query = '') =>
  call(`/api/teacher/lectures/${lectureId}/files${query}`, { cookie: cookie ?? (await teacherCookie()), method: 'POST', form: form(name, bytes) })

type Resource = { id: string; title: string; kind: string; externalUrl: string | null; file: { id: string; name: string; sizeBytes: number; downloadUrl: string } | null }

async function uploaded(name = 'mass-and-balance.pdf', bytes = pdf()) {
  const res = await upload(LECTURE, name, bytes)
  expect(res.status, JSON.stringify(res.json)).toBe(201)
  const resources = res.json.resources as Resource[]
  return resources.find((r) => r.file?.name === name)!
}

describe('teacher uploads', () => {
  it('checks the type from the bytes, the size, and who owns the lecture', async () => {
    const exe = await upload(LECTURE, 'setup.exe', enc.encode('MZ...') as Uint8Array<ArrayBuffer>)
    expect(exe.status).toBe(422)
    expect(exe.json.fieldErrors.file).toMatch(/not accepted/)
    const fake = await upload(LECTURE, 'notes.pdf', enc.encode('just text, not a pdf') as Uint8Array<ArrayBuffer>)
    expect(fake.json.fieldErrors.file).toMatch(/does not look like a real \.pdf/)
    const renamed = await upload(LECTURE, 'chart.png', pdf())
    expect(renamed.status).toBe(422)
    const empty = await upload(LECTURE, 'empty.pdf', new Uint8Array())
    expect(empty.json.fieldErrors.file).toMatch(/empty/)
    const big = new Uint8Array(MAX_FILE_BYTES + 1)
    big.set(pdf())
    const tooBig = await upload(LECTURE, 'huge.pdf', big)
    expect(tooBig.status).toBe(413)
    expect(tooBig.json.fieldErrors.file).toMatch(/25 MB/)

    const foreign = await upload('les-crs-mcc-1-1-1', 'x.pdf', pdf())
    expect(foreign.status).toBe(404)
    expect((await call(`/api/teacher/lectures/${LECTURE}/files`, { method: 'POST', form: form('x.pdf', pdf()) })).status).toBe(401)
    const noBucket = await call(`/api/teacher/lectures/${LECTURE}/files`, { cookie: await teacherCookie(), method: 'POST', form: form('x.pdf', pdf()), files: null })
    expect(noBucket.status).toBe(503)
  })

  it('stores the file privately under its own key and lists it on the lecture', async () => {
    const res = await upload(LECTURE, '../../Mass & balance (v2).pdf', pdf(), undefined, '?title=Mass%20and%20balance%20worksheet')
    expect(res.status).toBe(201)
    const resource = (res.json.resources as Resource[]).find((r) => r.title === 'Mass and balance worksheet')!
    expect(resource).toMatchObject({ kind: 'PDF', externalUrl: null, file: { name: 'Mass & balance (v2).pdf', downloadUrl: `/api/teacher/files/${resource.file!.id}` } })
    const row = await testDb().prepare(`SELECT storage_key, sha256, byte_size, purpose, course_id FROM media_assets WHERE id = ?1`).bind(resource.file!.id).first<{ storage_key: string; sha256: string; byte_size: number; purpose: string; course_id: string }>()
    expect(row).toMatchObject({ storage_key: `files/${resource.file!.id}`, byte_size: pdf().length, purpose: 'LESSON_RESOURCE', course_id: 'crs-ppl' })
    expect(row!.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(await testFiles().head(row!.storage_key)).not.toBeNull()

    const download = await call(resource.file!.downloadUrl, { cookie: await teacherCookie() })
    expect(download.status).toBe(200)
    expect(Array.from(download.bytes)).toEqual(Array.from(pdf()))
    expect(download.headers.get('content-type')).toBe('application/pdf')
    expect(download.headers.get('content-disposition')).toMatch(/^attachment; filename="Mass & balance \(v2\)\.pdf"/)
    expect(download.headers.get('x-content-type-options')).toBe('nosniff')
    expect(download.headers.get('content-security-policy')).toContain('sandbox')
  })
})

describe('student downloads', () => {
  it('serves files on open published lectures of the student’s course, and 404 to everyone else', async () => {
    const resource = await uploaded('nav-log.pdf')
    const lecture = await call(`/api/student/lectures/${LECTURE}`, { cookie: await studentCookie() })
    const seen = (lecture.json.resources as Resource[]).find((r) => r.id === resource.id)!
    expect(seen.file!.downloadUrl).toBe(`/api/student/files/${resource.file!.id}`)
    const ok = await call(seen.file!.downloadUrl, { cookie: await studentCookie() })
    expect(ok.status).toBe(200)

    expect((await call(seen.file!.downloadUrl, { cookie: await studentCookie(LILY) })).status).toBe(404)
    expect((await call(resource.file!.downloadUrl, { cookie: await teacherCookie(OTHER_TEACHER) })).status).toBe(404)
    expect((await call(seen.file!.downloadUrl)).status).toBe(401)

    // A file on a draft lecture is not served to students.
    const draft = await upload(DRAFT_LECTURE, 'draft-notes.pdf', pdf())
    const draftFile = (draft.json.resources as Resource[]).find((r) => r.file?.name === 'draft-notes.pdf')!.file!
    expect((await call(`/api/student/files/${draftFile.id}`, { cookie: await studentCookie() })).status).toBe(404)

    // Nor one outside the lecture's window.
    await testDb().prepare(`UPDATE lessons SET available_until = ?2 WHERE id = ?1`).bind(LECTURE, new Date(Date.now() - DAY).toISOString()).run()
    expect((await call(seen.file!.downloadUrl, { cookie: await studentCookie() })).status).toBe(404)
    await testDb().prepare(`UPDATE lessons SET available_until = NULL WHERE id = ?1`).bind(LECTURE).run()
  })

  it('stops serving a removed file at once, and the office purges it later', async () => {
    const resource = await uploaded('superseded.pdf')
    const fileId = resource.file!.id
    const removed = await call(`/api/teacher/lectures/${LECTURE}/resources/${resource.id}`, { cookie: await teacherCookie(), method: 'DELETE' })
    expect(removed.status).toBe(200)
    expect((await call(`/api/student/files/${fileId}`, { cookie: await studentCookie() })).status).toBe(404)
    expect((await call(`/api/teacher/files/${fileId}`, { cookie: await teacherCookie() })).status).toBe(404)

    const office = await adminCookie()
    const storage = await call('/api/admin/storage', { cookie: office })
    expect(storage.json.configured).toBe(true)
    const listed = storage.json.removed.find((r: { id: string }) => r.id === fileId)
    expect(listed).toMatchObject({ name: 'superseded.pdf', purpose: 'LESSON_RESOURCE' })

    // Not yet 30 days: nothing to purge.
    expect((await call('/api/admin/storage/purge', { cookie: office, method: 'POST', body: {} })).json.purged).toBe(0)
    await testDb().prepare(`UPDATE media_assets SET removed_at = ?2 WHERE id = ?1`).bind(fileId, new Date(Date.now() - 31 * DAY).toISOString()).run()
    const purge = await call('/api/admin/storage/purge', { cookie: office, method: 'POST', body: {} })
    expect(purge.json.purged).toBeGreaterThanOrEqual(1)
    expect(await testFiles().head(`files/${fileId}`)).toBeNull()
    const row = await testDb().prepare(`SELECT purged_at, original_name FROM media_assets WHERE id = ?1`).bind(fileId).first<{ purged_at: string | null; original_name: string }>()
    expect(row?.purged_at).toBeTruthy()
    const audit = await testDb().prepare(`SELECT detail FROM admin_actions WHERE action = 'FILES_PURGED'`).first<{ detail: string }>()
    expect(audit?.detail).toContain('superseded.pdf')
    expect((await call('/api/admin/storage', { cookie: await teacherCookie() })).status).toBe(404)
  })
})

describe('assignment hand-ins', () => {
  async function openAssignment(allowFileUpload: boolean) {
    const cookie = await teacherCookie()
    const created = await call('/api/teacher/assignments', {
      cookie,
      body: {
        courseId: 'crs-ppl',
        title: allowFileUpload ? 'Navigation log upload' : 'Short answer only',
        instructions: 'Plan the route and attach your log.',
        opensAt: new Date(Date.now() - DAY).toISOString(),
        dueAt: new Date(Date.now() + 7 * DAY).toISOString(),
        attemptsAllowed: 2,
        allowFileUpload,
      },
    })
    expect(created.status, JSON.stringify(created.json)).toBe(201)
    expect((await call(`/api/teacher/assignments/${created.json.id}/publish`, { cookie, method: 'POST', body: {} })).status).toBe(200)
    return created.json.id as string
  }

  it('attaches files to a draft attempt, hands in with files alone, and keeps them fixed after', async () => {
    const assignmentId = await openAssignment(true)
    const cookie = await studentCookie()
    const attempt = (await call(`/api/student/assignments/${assignmentId}/attempt`, { cookie, method: 'POST', body: {} })).json
    const attach = async (name: string, bytes: Uint8Array<ArrayBuffer>) => call(`/api/student/attempts/${attempt.id}/files`, { cookie, method: 'POST', form: form(name, bytes) })

    const first = await attach('route-log.pdf', pdf('route log'))
    expect(first.status).toBe(201)
    expect(first.json.files.map((f: { name: string }) => f.name)).toEqual(['route-log.pdf'])
    const second = await attach('chart.png', png())
    const chart = second.json.files.find((f: { name: string }) => f.name === 'chart.png')
    const dropped = await call(`/api/student/attempts/${attempt.id}/files/${chart.id}`, { cookie, method: 'DELETE' })
    expect(dropped.json.files.map((f: { name: string }) => f.name)).toEqual(['route-log.pdf'])
    for (const n of [1, 2, 3, 4]) expect((await attach(`page-${n}.pdf`, pdf())).status).toBe(201)
    const sixth = await attach('one-too-many.pdf', pdf())
    expect(sixth.json.fieldErrors.file).toMatch(/up to 5 files/)

    // Another student and another teacher cannot see the attempt's files.
    const fileUrl = first.json.files[0].downloadUrl as string
    expect((await call(fileUrl, { cookie })).status).toBe(200)
    expect((await call(fileUrl, { cookie: await studentCookie({ email: 'theo.bennett@fadec.example', password: 'fadec-demo-2026' }) })).status).toBe(404)
    // The teacher sees nothing until it is handed in.
    const fileId = first.json.files[0].id as string
    expect((await call(`/api/teacher/files/${fileId}`, { cookie: await teacherCookie() })).status).toBe(404)

    const handedIn = await call(`/api/student/attempts/${attempt.id}/submit`, { cookie, body: { text: '' } })
    expect(handedIn.status, JSON.stringify(handedIn.json)).toBe(200)
    expect(handedIn.json.files).toHaveLength(5)
    expect((await attach('late-extra.pdf', pdf())).status).toBe(409)
    expect((await call(`/api/student/attempts/${attempt.id}/files/${fileId}`, { cookie, method: 'DELETE' })).status).toBe(409)

    const detail = await call(`/api/teacher/submissions/${attempt.id}`, { cookie: await teacherCookie() })
    expect(detail.json.files.map((f: { name: string }) => f.name)).toContain('route-log.pdf')
    const teacherDownload = await call(detail.json.files[0].downloadUrl, { cookie: await teacherCookie() })
    expect(teacherDownload.status).toBe(200)
    expect((await call(detail.json.files[0].downloadUrl, { cookie: await teacherCookie(OTHER_TEACHER) })).status).toBe(404)
    expect((await call(`/api/admin/files/${fileId}`, { cookie: await adminCookie() })).status).toBe(200)

    // A second attempt starts with no files; the first keeps its own.
    const again = (await call(`/api/student/assignments/${assignmentId}/attempt`, { cookie, method: 'POST', body: {} })).json
    expect(again.files).toEqual([])
    const view = await call(`/api/student/assignments/${assignmentId}`, { cookie })
    expect(view.json.attempts.find((a: { id: string }) => a.id === attempt.id).files).toHaveLength(5)

    const storage = await call('/api/admin/storage', { cookie: await adminCookie() })
    const ppl = storage.json.courses.find((c: { courseId: string }) => c.courseId === 'crs-ppl')
    expect(ppl.submissionBytes).toBeGreaterThan(0)
  })

  it('refuses files where the assignment does not take them, and empty hand-ins', async () => {
    const assignmentId = await openAssignment(false)
    const cookie = await studentCookie()
    const attempt = (await call(`/api/student/assignments/${assignmentId}/attempt`, { cookie, method: 'POST', body: {} })).json
    const res = await call(`/api/student/attempts/${attempt.id}/files`, { cookie, method: 'POST', form: form('x.pdf', pdf()) })
    expect(res.status).toBe(409)
    expect((await call(`/api/student/attempts/${attempt.id}/submit`, { cookie, body: { text: ' ' } })).status).toBe(422)
    expect((await call(`/api/student/attempts/${attempt.id}/files`, { cookie: await studentCookie(LILY), method: 'POST', form: form('x.pdf', pdf()) })).status).toBe(404)
  })
})
