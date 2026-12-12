/*
  File storage (M8): checking, storing, serving and purging uploaded files.

  Bytes go to the R2 bucket bound as FILES under `files/<asset id>`, never
  under the uploaded name. The type is decided from the extension and must
  agree with the file's first bytes: a renamed executable is refused, not
  stored. Every file is served through the Worker with `attachment`, `nosniff`
  and a sandboxing CSP, so nothing uploaded can run in the app's origin.

  Who may open a file is decided in the routes, from the same enrolment and
  ownership rules as the rest of the API. This module answers "what is this
  file" and "send its bytes".
*/
import { ACCEPTED_FILES, MAX_FILE_BYTES, PURGE_AFTER_DAYS, type StorageSummaryDTO, type StoredFileDTO, type StoredFileKind } from '../contracts/files'
import { newId } from './auth/crypto'
import { apiError } from './errors'
import { placeholders, query, queryOne, type Db } from '../teacher/sql'

const DAY = 864e5
const iso = (ms: number) => new Date(ms).toISOString()

export type AssetRow = {
  id: string
  storage_key: string
  original_name: string
  content_type: string
  kind: StoredFileKind
  byte_size: number
  sha256: string
  purpose: 'LESSON_RESOURCE' | 'SUBMISSION'
  course_id: string
  uploaded_by_role: 'TEACHER' | 'STUDENT'
  uploaded_by_id: string
  created_at: string
  removed_at: string | null
  purged_at: string | null
}

export const storageMissing = () => apiError(503, 'File storage is not set up for this environment yet.')
export const fileNotFound = () => apiError(404, 'That file could not be found.')

export function fileDTO(row: Pick<AssetRow, 'id' | 'original_name' | 'kind' | 'byte_size' | 'created_at'>, base: string): StoredFileDTO {
  return { id: row.id, name: row.original_name, kind: row.kind, sizeBytes: row.byte_size, uploadedAt: row.created_at, downloadUrl: `${base}/${row.id}` }
}

/** A live (not removed) asset by id. */
export async function liveAsset(db: Db, id: string): Promise<AssetRow | null> {
  return queryOne<AssetRow>(db, `SELECT * FROM media_assets WHERE id = ?1 AND removed_at IS NULL AND purged_at IS NULL`, id)
}

/* ------------------------------ checking --------------------------------- */

const startsWith = (bytes: Uint8Array, sig: number[]) => sig.every((b, i) => bytes[i] === b)
const ZIP = [0x50, 0x4b, 0x03, 0x04]

/** Does the file's beginning match what its extension claims? */
function signatureMatches(ext: string, head: Uint8Array): boolean {
  switch (ext) {
    case 'pdf':
      return startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-
    case 'png':
      return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    case 'jpg':
    case 'jpeg':
      return startsWith(head, [0xff, 0xd8, 0xff])
    case 'pptx':
    case 'xlsx':
    case 'docx':
    case 'zip':
      return startsWith(head, ZIP)
    case 'csv':
    case 'txt': {
      // Plain text: valid UTF-8 and no NUL bytes in what we look at.
      if (head.includes(0)) return false
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(head.length === 4096 ? head.subarray(0, 4092) : head)
        return true
      } catch {
        return false
      }
    }
    default:
      return false
  }
}

/** A name safe to store and to send back in a header: no paths, no control characters, at most 120 characters. */
export function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, '').trim()
  if (cleaned.length <= 120) return cleaned
  const dot = cleaned.lastIndexOf('.')
  const ext = dot > 0 ? cleaned.slice(dot) : ''
  return cleaned.slice(0, 120 - ext.length) + ext
}

export type CheckedFile = { name: string; ext: string; kind: StoredFileKind; contentType: string; bytes: Uint8Array<ArrayBuffer> }

/** The upload's single `file` field, checked. Returns a field error to show, or the file. */
export async function readUpload(req: Request): Promise<{ file: CheckedFile } | { error: string; status: 413 | 422 }> {
  const declared = Number(req.headers.get('content-length') ?? '0')
  // Allow some room for the multipart envelope around the file itself.
  if (declared > MAX_FILE_BYTES + 64 * 1024) return { error: tooLarge(), status: 413 }
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return { error: 'Send the file as a form upload.', status: 422 }
  }
  const file = form.get('file')
  if (!file || typeof file === 'string') return { error: 'Choose a file to upload.', status: 422 }
  if (file.size === 0) return { error: 'That file is empty.', status: 422 }
  if (file.size > MAX_FILE_BYTES) return { error: tooLarge(), status: 413 }
  const name = cleanName(file.name)
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  const type = ACCEPTED_FILES[ext]
  if (!name || !type) return { error: `That kind of file is not accepted. Use ${acceptedList()}.`, status: 422 }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!signatureMatches(ext, bytes.subarray(0, 4096))) return { error: `That file does not look like a real .${ext} file. Save it again and retry.`, status: 422 }
  return { file: { name, ext, kind: type.kind, contentType: type.contentType, bytes } }
}

const tooLarge = () => `Files can be up to ${MAX_FILE_BYTES / 1024 / 1024} MB.`
const acceptedList = () => 'PDF, PowerPoint, Excel, Word, CSV, text, PNG, JPEG or ZIP'

/* ------------------------------ storing ---------------------------------- */

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Put the bytes in the bucket, then record the asset. The row's insert is
 * returned as a statement so it can share a batch with whatever links to it.
 * If that batch fails, the object is left behind with no row: harmless, and
 * cheaper than the opposite (a row whose bytes are missing).
 */
export async function storeFile(
  db: Db,
  bucket: R2Bucket,
  file: CheckedFile,
  meta: { purpose: AssetRow['purpose']; courseId: string; role: AssetRow['uploaded_by_role']; uploaderId: string },
  now = Date.now(),
): Promise<{ id: string; insert: D1PreparedStatement }> {
  const id = newId('file')
  const key = `files/${id}`
  const sha = await sha256Hex(file.bytes)
  await bucket.put(key, file.bytes, {
    httpMetadata: { contentType: file.contentType },
    customMetadata: { name: file.name, purpose: meta.purpose, course: meta.courseId },
    sha256: sha,
  })
  const insert = db
    .prepare(
      `INSERT INTO media_assets (id, storage_key, original_name, content_type, kind, byte_size, sha256, purpose, course_id, uploaded_by_role, uploaded_by_id, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    )
    .bind(id, key, file.name, file.contentType, file.kind, file.bytes.length, sha, meta.purpose, meta.courseId, meta.role, meta.uploaderId, iso(now))
  return { id, insert }
}

/** Live files on each of these attempts, in the order they were added. */
export async function filesForSubmissions(db: Db, submissionIds: string[], base: string): Promise<Map<string, StoredFileDTO[]>> {
  const map = new Map<string, StoredFileDTO[]>()
  if (!submissionIds.length) return map
  const rows = await query<AssetRow & { submission_id: string }>(
    db,
    `SELECT m.*, f.submission_id FROM submission_files f JOIN media_assets m ON m.id = f.media_asset_id
      WHERE f.submission_id IN (${placeholders(submissionIds.length)}) AND m.removed_at IS NULL AND m.purged_at IS NULL
      ORDER BY f.position, f.added_at`,
    ...submissionIds,
  )
  for (const r of rows) {
    const list = map.get(r.submission_id) ?? []
    list.push(fileDTO(r, base))
    map.set(r.submission_id, list)
  }
  return map
}

export const removeStatement = (db: Db, assetId: string, now = Date.now()) =>
  db.prepare(`UPDATE media_assets SET removed_at = COALESCE(removed_at, ?2) WHERE id = ?1`).bind(assetId, iso(now))

/** Send a file's bytes. The caller has already decided the reader may have it. */
export async function serveFile(bucket: R2Bucket, row: AssetRow): Promise<Response> {
  const object = await bucket.get(row.storage_key)
  if (!object) {
    console.error(`File ${row.id} has a record but no object at ${row.storage_key}`)
    return fileNotFound()
  }
  const encoded = encodeURIComponent(row.original_name)
  const ascii = row.original_name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return new Response(object.body, {
    headers: {
      'content-type': row.content_type,
      'content-length': String(object.size),
      'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, no-store',
    },
  })
}

/* ------------------------------ office ----------------------------------- */

export async function storageSummary(db: Db): Promise<StorageSummaryDTO> {
  const [courses, removed] = await Promise.all([
    query<{ course_id: string; title: string; files: number; bytes: number; lecture_bytes: number; submission_bytes: number }>(
      db,
      `SELECT m.course_id, c.title, COUNT(*) AS files, SUM(m.byte_size) AS bytes,
              SUM(CASE WHEN m.purpose = 'LESSON_RESOURCE' THEN m.byte_size ELSE 0 END) AS lecture_bytes,
              SUM(CASE WHEN m.purpose = 'SUBMISSION' THEN m.byte_size ELSE 0 END) AS submission_bytes
         FROM media_assets m JOIN courses c ON c.id = m.course_id
        WHERE m.purged_at IS NULL
        GROUP BY m.course_id ORDER BY bytes DESC, c.title COLLATE NOCASE`,
    ),
    query<{ id: string; original_name: string; title: string; purpose: AssetRow['purpose']; byte_size: number; removed_at: string }>(
      db,
      `SELECT m.id, m.original_name, c.title, m.purpose, m.byte_size, m.removed_at
         FROM media_assets m JOIN courses c ON c.id = m.course_id
        WHERE m.removed_at IS NOT NULL AND m.purged_at IS NULL ORDER BY m.removed_at LIMIT 500`,
    ),
  ])
  const sum = (key: 'files' | 'bytes' | 'lecture_bytes' | 'submission_bytes') => courses.reduce((n, r) => n + (r[key] ?? 0), 0)
  return {
    limitBytesPerFile: MAX_FILE_BYTES,
    totals: { files: sum('files'), bytes: sum('bytes'), lectureBytes: sum('lecture_bytes'), submissionBytes: sum('submission_bytes') },
    courses: courses.map((r) => ({ courseId: r.course_id, title: r.title, files: r.files, bytes: r.bytes, lectureBytes: r.lecture_bytes, submissionBytes: r.submission_bytes })),
    removed: removed.map((r) => ({
      id: r.id,
      name: r.original_name,
      courseTitle: r.title,
      purpose: r.purpose,
      sizeBytes: r.byte_size,
      removedAt: r.removed_at,
      purgeableFrom: iso(Date.parse(r.removed_at) + PURGE_AFTER_DAYS * DAY),
    })),
    purgeAfterDays: PURGE_AFTER_DAYS,
  }
}

/**
 * Delete the bytes of files removed at least PURGE_AFTER_DAYS ago and mark
 * them purged. The rows stay, so history still names the file.
 */
export async function purgeRemoved(db: Db, bucket: R2Bucket, actorUserId: string, now = Date.now()): Promise<{ purged: number; bytes: number; names: string[] }> {
  const due = await query<{ id: string; storage_key: string; byte_size: number; original_name: string }>(
    db,
    `SELECT id, storage_key, byte_size, original_name FROM media_assets WHERE removed_at IS NOT NULL AND purged_at IS NULL AND removed_at <= ?1 LIMIT 500`,
    iso(now - PURGE_AFTER_DAYS * DAY),
  )
  if (!due.length) return { purged: 0, bytes: 0, names: [] }
  await bucket.delete(due.map((r) => r.storage_key))
  await db
    .prepare(`UPDATE media_assets SET purged_at = ?1, purged_by_user_id = ?2 WHERE id IN (${placeholders(due.length)})`)
    .bind(iso(now), actorUserId, ...due.map((r) => r.id))
    .run()
  return { purged: due.length, bytes: due.reduce((n, r) => n + r.byte_size, 0), names: due.map((r) => r.original_name) }
}
