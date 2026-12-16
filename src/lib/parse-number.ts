/* Numbers typed into the quiz screens. The server checks again: this only spares a round trip. */

/** A decimal typed with a point or a comma, or null. */
export function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(',', '.')
  if (!cleaned || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}
