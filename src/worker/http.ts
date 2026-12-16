/* Request helpers shared by every route file. */

/** The body as a JSON object, or null for anything else (array, scalar, malformed JSON). */
export async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json()
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Cookies get `Secure` only over https, so loopback development still works. */
export const secureRequest = (c: { req: { url: string } }) => new URL(c.req.url).protocol === 'https:'

export const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
