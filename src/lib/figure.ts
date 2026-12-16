/*
  Splits a display figure into the parts a count-up animation needs. Numbers and
  simple strings like "1,600", "94%" or "£8,400" parse; anything else (a ratio
  like "1:9", a dash, "Not tracked", "12.4 MB") returns null and is shown as is.
*/
const FIGURE = /^([^\d\s-]*)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?([^\d]*)$/

export function parseFigure(value: string | number): { to: number; prefix: string; suffix: string; separator: string; decimals: number } | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    const decimals = Number.isInteger(value) ? 0 : Math.min(2, String(value).split('.')[1]?.length ?? 0)
    return { to: value, prefix: '', suffix: '', separator: '', decimals }
  }
  const m = FIGURE.exec(value.trim())
  if (!m) return null
  const [, prefix, whole, fraction = '', suffix] = m
  if (prefix.length > 2 || suffix.length > 2) return null
  return {
    to: Number(`${whole.replace(/,/g, '')}${fraction ? `.${fraction}` : ''}`),
    prefix,
    suffix,
    separator: whole.includes(',') ? ',' : '',
    decimals: fraction.length,
  }
}
