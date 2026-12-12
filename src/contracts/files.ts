/*
  Stored files (M8): lecture resources and assignment hand-ins.

  Files go to private storage through the Worker, which checks each file's
  type from its first bytes, not its name, and keeps a SHA-256 of it. They
  come back only through the Worker, after the same access checks as the
  rest of the API: a file someone may not open answers 404.

  Removing a file hides it at once. The bytes stay in storage until the
  office purges removed files, at least PURGE_AFTER_DAYS later. The record
  stays after a purge, so history still names the file.
*/
import type { Id, IsoDateTime } from './common'

/** 25 MB, decided by the product owner. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024
/** Files on one assignment attempt. */
export const MAX_FILES_PER_ATTEMPT = 5
export const PURGE_AFTER_DAYS = 30

export type StoredFileKind = 'PDF' | 'SLIDES' | 'SPREADSHEET' | 'DOCUMENT' | 'IMAGE' | 'ARCHIVE' | 'TEXT'

/** What may be uploaded, by extension. The file's first bytes must agree. */
export const ACCEPTED_FILES: Record<string, { kind: StoredFileKind; contentType: string; label: string }> = {
  pdf: { kind: 'PDF', contentType: 'application/pdf', label: 'PDF' },
  pptx: { kind: 'SLIDES', contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'PowerPoint' },
  xlsx: { kind: 'SPREADSHEET', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel' },
  docx: { kind: 'DOCUMENT', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word' },
  csv: { kind: 'SPREADSHEET', contentType: 'text/csv; charset=utf-8', label: 'CSV' },
  txt: { kind: 'TEXT', contentType: 'text/plain; charset=utf-8', label: 'Text' },
  png: { kind: 'IMAGE', contentType: 'image/png', label: 'PNG image' },
  jpg: { kind: 'IMAGE', contentType: 'image/jpeg', label: 'JPEG image' },
  jpeg: { kind: 'IMAGE', contentType: 'image/jpeg', label: 'JPEG image' },
  zip: { kind: 'ARCHIVE', contentType: 'application/zip', label: 'ZIP' },
}

/** For an <input accept>. */
export const ACCEPT_ATTRIBUTE = Object.keys(ACCEPTED_FILES)
  .map((ext) => `.${ext}`)
  .join(',')

export type StoredFileDTO = {
  id: Id
  name: string
  kind: StoredFileKind
  sizeBytes: number
  uploadedAt: IsoDateTime
  /** Where this caller downloads it: a route of their own workspace. */
  downloadUrl: string
}

/** The office's storage page. Sizes are the stored byte counts, not estimates. */
export type StorageSummaryDTO = {
  limitBytesPerFile: number
  totals: { files: number; bytes: number; lectureBytes: number; submissionBytes: number }
  courses: { courseId: Id; title: string; files: number; bytes: number; lectureBytes: number; submissionBytes: number }[]
  /** Removed but not yet purged, oldest first. */
  removed: { id: Id; name: string; courseTitle: string; purpose: 'LESSON_RESOURCE' | 'SUBMISSION'; sizeBytes: number; removedAt: IsoDateTime; purgeableFrom: IsoDateTime }[]
  purgeAfterDays: number
}

export type PurgeResultDTO = { purged: number; bytes: number }
