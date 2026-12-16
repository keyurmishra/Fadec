/*
  Runs the Worker's Hono app in Node against a real (in-memory) D1 database.

  Wrangler's platform proxy (Miniflare underneath) provides the D1 binding, so
  the SQL the routes issue is executed by the same engine the deployed Worker
  uses. Each test file gets its own database, built from the files in
  migrations/ before the first request; the Worker then seeds the demo data and
  demo accounts on the first /api request, as it does locally and on staging.
*/
import { getPlatformProxy } from 'wrangler'
import { afterAll } from 'vitest'

import { DEMO_PASSWORD } from '../src/teacher/account-seed'
import app from '../src/worker/index'
import { applyMigrations } from './migrations'

export { DEMO_PASSWORD }

// Bindings from wrangler.jsonc, held in memory only: nothing is written to .wrangler/.
const proxy = await getPlatformProxy<{ DB: D1Database; FILES: R2Bucket }>({ persist: false, envFiles: [] })

afterAll(() => proxy.dispose())

const assets = { fetch: async () => new Response('asset', { status: 200 }) } as unknown as Fetcher

type TestEnv = { ASSETS: Fetcher; DB: D1Database; FILES?: R2Bucket; SEED_DEMO?: string; EMAIL_MODE?: string; EMAIL_FROM?: string; EMAIL_DAILY_CAP?: string; RESEND_API_KEY?: string }

let env: TestEnv | null = null

async function getEnv() {
  if (!env) {
    await applyMigrations(proxy.env.DB)
    env = { ASSETS: assets, DB: proxy.env.DB, FILES: proxy.env.FILES, SEED_DEMO: 'true', EMAIL_MODE: 'log', EMAIL_FROM: 'FADEC <no-reply@fadec.example>' }
  }
  return env
}

/** The test file's own in-memory D1 database, for tests that build or inspect one directly. */
export const testDb = () => proxy.env.DB

/** The email settings the test environment's routes use (LOG mode). */
export const testEmailSettings = () => ({ mode: 'LOG' as const, from: 'FADEC <no-reply@fadec.example>', dailyCap: 100, apiKey: null })

/** The test file's own in-memory R2 bucket. */
export const testFiles = () => proxy.env.FILES

type CallOptions = {
  method?: string
  body?: unknown
  rawBody?: string
  cookie?: string
  contentType?: string
  db?: D1Database
  seedDemo?: string | null
  /**
   * The caller's IP (`cf-connecting-ip`). By default every call gets its own,
   * so rate limits only meet a test that pins one on purpose.
   */
  ip?: string
  headers?: Record<string, string>
  /** A multipart body (file uploads). The boundary header is set by the Request. */
  form?: FormData
  /** Replace the R2 binding: null leaves the environment without one. */
  files?: R2Bucket | null
  /** Override email settings, such as { EMAIL_MODE: 'off' }. */
  email?: Partial<Pick<TestEnv, 'EMAIL_MODE' | 'EMAIL_FROM' | 'EMAIL_DAILY_CAP' | 'RESEND_API_KEY'>>
}

let nextIp = 1
const freshIp = () => `198.51.100.${nextIp++ % 250}-${nextIp}`

/** Sends one request through the app and returns the status, headers and parsed JSON. */
export async function call(path: string, { method, body, rawBody, cookie, contentType, db, seedDemo, ip, headers: extra, form, files, email }: CallOptions = {}) {
  const base = await getEnv()
  let bindings = base
  if (db) bindings = { ...bindings, DB: db }
  if (seedDemo !== undefined) bindings = { ...bindings, SEED_DEMO: seedDemo ?? undefined }
  if (files !== undefined) bindings = { ...bindings, FILES: files ?? undefined }
  if (email) bindings = { ...bindings, ...email }
  const headers = new Headers(extra)
  if (cookie) headers.set('cookie', cookie)
  headers.set('cf-connecting-ip', ip ?? freshIp())
  let payload: string | FormData | undefined
  if (form) payload = form
  else if (rawBody !== undefined) payload = rawBody
  else if (body !== undefined) payload = JSON.stringify(body)
  if (payload !== undefined && !form) headers.set('content-type', contentType ?? 'application/json')
  const res = await app.fetch(
    new Request(`http://localhost${path}`, { method: method ?? (payload !== undefined ? 'POST' : 'GET'), headers, body: payload }),
    bindings,
  )
  const bytes = new Uint8Array(await res.arrayBuffer())
  const text = new TextDecoder().decode(bytes)
  let json: any = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  return { status: res.status, headers: res.headers, json, bytes }
}

/** The `name=value` part of a Set-Cookie header, ready to send back. */
export const cookieFrom = (headers: Headers) => (headers.get('set-cookie') ?? '').split(';')[0]

type Who = { email: string; password?: string }

export const TEACHER = { email: 'naveen.rao@fadec.example', password: DEMO_PASSWORD, teacherId: 'TCH-2011-004' }
export const OTHER_TEACHER = { email: 'tomas.rehn@fadec.example', password: DEMO_PASSWORD, teacherId: 'TCH-2015-011' }
export const STUDENT = { email: 'priya.nair@fadec.example', password: DEMO_PASSWORD, studentId: 'u-001' }
export const ADMIN = { email: 'admin@fadec.example', password: DEMO_PASSWORD }

/** Sign in through the real route and return the session cookie. */
export async function signIn(who: Who, workspace?: string) {
  const res = await call('/api/auth/signin', { body: { email: who.email, password: who.password ?? DEMO_PASSWORD, workspace } })
  if (res.status !== 200) throw new Error(`sign-in failed for ${who.email}: ${res.status} ${JSON.stringify(res.json)}`)
  return cookieFrom(res.headers)
}

// Signing in hashes a password, so each account signs in once per test file.
// Tests that end sessions sign in with signIn() directly instead.
const cookies = new Map<string, Promise<string>>()
const cached = (who: Who) => {
  let cookie = cookies.get(who.email)
  if (!cookie) {
    cookie = signIn(who)
    cookies.set(who.email, cookie)
  }
  return cookie
}

export const teacherCookie = (who: Who = TEACHER) => cached(who)
export const studentCookie = (who: Who = STUDENT) => cached(who)
export const adminCookie = (who: Who = ADMIN) => cached(who)
