import { Download, FileArchive, FileImage, FileSpreadsheet, FileText, Presentation, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'

import { ACCEPT_ATTRIBUTE, MAX_FILE_BYTES, type StoredFileDTO, type StoredFileKind } from '../contracts/files'
import { cx } from '../lib/cx'
import { formatBytes } from '../lib/upload'
import { Button } from './Button'

/* Pieces for stored files: an icon by kind, a download row, and an upload button. */

const ICONS: Record<StoredFileKind, typeof FileText> = {
  PDF: FileText,
  DOCUMENT: FileText,
  TEXT: FileText,
  SLIDES: Presentation,
  SPREADSHEET: FileSpreadsheet,
  IMAGE: FileImage,
  ARCHIVE: FileArchive,
}

export function FileIcon({ kind, className }: { kind: StoredFileKind; className?: string }) {
  const Icon = ICONS[kind] ?? FileText
  return <Icon className={cx('size-4', className)} aria-hidden />
}

/** One stored file, downloadable. `onRemove` adds a remove button. */
export function FileRow({ file, title, onRemove, removing }: { file: StoredFileDTO; title?: string; onRemove?: () => void; removing?: boolean }) {
  return (
    <div className="flex items-center gap-3 px-5 py-3">
      <span className="flex size-8 shrink-0 items-center justify-center border border-line bg-surface-2 text-muted">
        <FileIcon kind={file.kind} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <a href={file.downloadUrl} download className="truncate text-[13.5px] font-medium underline decoration-transparent underline-offset-4 hover:decoration-amber">
          {title ?? file.name}
        </a>
        <span className="truncate text-[11.5px] text-muted">
          {title ? `${file.name} · ` : ''}
          {formatBytes(file.sizeBytes)}
        </span>
      </span>
      <a href={file.downloadUrl} download aria-label={`Download ${file.name}`} className="inline-flex size-8 shrink-0 items-center justify-center text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-amber-deep">
        <Download className="size-4" aria-hidden />
      </a>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${file.name}`}
          disabled={removing}
          onClick={onRemove}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-[2px] text-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-2 focus-visible:outline-amber-deep disabled:opacity-50"
        >
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  )
}

/** A button that opens the file chooser and hands back the chosen file. */
export function UploadButton({ onFile, busy, disabled, label = 'Upload a file', size = 'sm', variant = 'secondary' }: { onFile: (file: File) => void; busy?: boolean; disabled?: boolean; label?: string; size?: 'sm' | 'md'; variant?: 'primary' | 'secondary' }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT_ATTRIBUTE}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) onFile(file)
        }}
      />
      <Button size={size} variant={variant} icon={<Upload className="size-3.5" aria-hidden />} loading={busy} disabled={disabled} onClick={() => input.current?.click()}>
        {label}
      </Button>
    </>
  )
}

export const UPLOAD_HINT = `PDF, PowerPoint, Excel, Word, CSV, text, PNG, JPEG or ZIP, up to ${MAX_FILE_BYTES / 1024 / 1024} MB.`

/** Holds an upload in progress so the button can show it. */
export function useUpload() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return { busy, setBusy, error, setError }
}
