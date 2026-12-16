import { describe, expect, it } from 'vitest'

import { deliverOutbox, emailSettings, emailStatement, renderHtml, resendSender, type EmailSender, type OutgoingEmail, type SendResult } from '../src/worker/email'
import type { Env } from '../src/worker/env'
import { call, testDb } from './harness'

/*
  M9: the outbox sender on its own. Rows are written straight into this file's
  own database and delivered with a fake sender, so every outcome (sent,
  retried, failed, held back, skipped) is checked against stored rows.
*/
const MIN = 60_000
const settings = { mode: 'RESEND' as const, from: 'FADEC <no-reply@fadec.example>', dailyCap: 100, apiKey: 'test-key' }

type Row = { id: string; status: string; attempts: number; body: string; note: string | null; next_attempt_at: string; sent_at: string | null; provider_id: string | null }
const row = async (key: string) => (await testDb().prepare(`SELECT * FROM email_outbox WHERE dedupe_key = ?1`).bind(key).first<Row>())!

let n = 0
async function queue(over: Partial<Parameters<typeof emailStatement>[2]> = {}, now = Date.now()) {
  const key = over.dedupeKey ?? `t:${++n}`
  await emailStatement(testDb(), 'RESEND', { kind: 'TEST', dedupeKey: key, to: `person${n}@example.com`, userId: null, subject: 'Hello', body: 'Body text', ...over }, now).run()
  return key
}

/** Sends nothing: answers each email with the next scripted result and keeps what it was given. */
function fake(...results: SendResult[]): EmailSender & { sent: OutgoingEmail[] } {
  const sent: OutgoingEmail[] = []
  return {
    sent,
    async send(email) {
      sent.push(email)
      return results.length > 1 ? results.shift()! : (results[0] ?? { ok: true, providerId: 'p-1' })
    },
  }
}

/** Clear the queue between tests: nothing else in this file writes to it. */
const reset = () => testDb().prepare(`DELETE FROM email_outbox`).run()

describe('email settings', () => {
  it('defaults to off, and reads the mode, sender and daily cap', () => {
    expect(emailSettings({} as Env)).toMatchObject({ mode: 'OFF', dailyCap: 100, from: null, apiKey: null })
    expect(emailSettings({ EMAIL_MODE: 'Resend', EMAIL_FROM: ' a@b.c ', EMAIL_DAILY_CAP: '40', RESEND_API_KEY: 'k' } as Env)).toMatchObject({ mode: 'RESEND', from: 'a@b.c', dailyCap: 40, apiKey: 'k' })
    expect(emailSettings({ EMAIL_MODE: 'smtp', EMAIL_DAILY_CAP: '-1' } as Env)).toMatchObject({ mode: 'OFF', dailyCap: 100 })
  })
})

describe('delivering the outbox', () => {
  it('sends due rows once, and clears a password-link body after sending', async () => {
    await call('/api/health') // migrates this file's database
    await reset()
    const plain = await queue()
    const secret = await queue({ kind: 'PASSWORD_LINK', body: 'Your link: https://x/account/password#token=abc', sensitive: true })
    const later = await queue({}, Date.now() + 10 * MIN)

    const sender = fake()
    // Two runs at once: each row is claimed before it is sent, so nobody gets two copies.
    const [a, b] = await Promise.all([deliverOutbox(testDb(), settings, sender), deliverOutbox(testDb(), settings, sender)])
    expect(a.sent + b.sent).toBe(2)
    expect(sender.sent).toHaveLength(2)
    expect(new Set(sender.sent.map((e) => e.id)).size).toBe(2)

    expect(await row(plain)).toMatchObject({ status: 'SENT', attempts: 1, body: 'Body text', provider_id: 'p-1' })
    expect(await row(secret)).toMatchObject({ status: 'SENT', body: '' })
    expect((await row(later)).status).toBe('QUEUED')
    // The HTML part is built from the text, links made clickable.
    expect(sender.sent.find((e) => e.text.includes('token'))!.html).toContain('<a href="https://x/account/password#token=abc"')
  })

  it('retries with growing gaps, then gives up after five attempts', async () => {
    await reset()
    const key = await queue()
    const failing = fake({ ok: false, kind: 'retry', error: 'Resend answered 503' })
    let now = Date.now()
    await deliverOutbox(testDb(), settings, failing, now)
    let r = await row(key)
    expect(r).toMatchObject({ status: 'QUEUED', attempts: 1, note: 'Resend answered 503' })
    expect(Date.parse(r.next_attempt_at) - now).toBe(MIN)

    // Not due yet: nothing is tried.
    await deliverOutbox(testDb(), settings, failing, now + 30_000)
    expect(failing.sent).toHaveLength(1)

    for (let i = 0; i < 4; i++) {
      now = Date.parse((await row(key)).next_attempt_at)
      await deliverOutbox(testDb(), settings, failing, now)
    }
    r = await row(key)
    expect(r).toMatchObject({ status: 'FAILED', attempts: 5 })
    expect(failing.sent).toHaveLength(5)
  })

  it('fails a permanent error straight away, and counts no attempt for quota or setup problems', async () => {
    await reset()
    const bad = await queue()
    await deliverOutbox(testDb(), settings, fake({ ok: false, kind: 'permanent', error: 'Resend answered 422' }))
    expect(await row(bad)).toMatchObject({ status: 'FAILED', attempts: 1 })

    await reset()
    const first = await queue()
    const second = await queue()
    const quota = fake({ ok: false, kind: 'quota', error: 'Resend answered 429 (daily_quota_exceeded)' })
    await deliverOutbox(testDb(), settings, quota)
    // The run stops at the first quota answer: the second row is not even tried.
    expect(quota.sent).toHaveLength(1)
    const held = await row(first)
    expect(held).toMatchObject({ status: 'QUEUED', attempts: 0 })
    expect(held.next_attempt_at.endsWith('T00:00:00.000Z')).toBe(true)
    expect((await row(second)).attempts).toBe(0)

    await reset()
    const unset = await queue()
    await deliverOutbox(testDb(), { ...settings, apiKey: null }, resendSender({ apiKey: null, from: settings.from }))
    expect(await row(unset)).toMatchObject({ status: 'QUEUED', attempts: 0, note: 'RESEND_API_KEY is not set for this environment.' })
  })

  it('holds rows back once the daily cap is reached, and sends them when the window has room', async () => {
    await reset()
    const keys = [await queue(), await queue(), await queue()]
    const now = Date.now()
    const sender = fake()
    const result = await deliverOutbox(testDb(), { ...settings, dailyCap: 2 }, sender, now)
    expect(result.sent).toBe(2)
    const third = await deliverOutbox(testDb(), { ...settings, dailyCap: 2 }, sender, now + 1000)
    expect(third.held).toBe(1)
    const waiting = (await Promise.all(keys.map(row))).find((r) => r.status === 'QUEUED')!
    expect(waiting.note).toMatch(/Daily limit of 2 reached/)
    expect(Date.parse(waiting.next_attempt_at)).toBeGreaterThan(now + 23 * 60 * MIN)

    await deliverOutbox(testDb(), { ...settings, dailyCap: 2 }, sender, now + 24 * 60 * MIN + 1000)
    expect((await Promise.all(keys.map(row))).every((r) => r.status === 'SENT')).toBe(true)
  })

  it('skips expired links, and skips everything when email is off', async () => {
    await reset()
    const now = Date.now()
    const expired = await queue({ kind: 'PASSWORD_LINK', sensitive: true, body: 'secret', expiresAt: new Date(now - 1000).toISOString() })
    const fresh = await queue()
    await deliverOutbox(testDb(), { ...settings, mode: 'OFF' }, null, now)
    expect(await row(expired)).toMatchObject({ status: 'SKIPPED', body: '', note: 'Expired before it could be sent.' })
    expect(await row(fresh)).toMatchObject({ status: 'SKIPPED', note: 'Email is off in this environment.' })

    // Written while email is off: kept as skipped, and a secret body is never stored.
    await emailStatement(testDb(), 'OFF', { kind: 'PASSWORD_LINK', dedupeKey: 'off-secret', to: 'a@b.c', userId: null, subject: 's', body: 'secret', sensitive: true }).run()
    expect(await row('off-secret')).toMatchObject({ status: 'SKIPPED', body: '' })
  })

  it('never writes the same event twice', async () => {
    await reset()
    await queue({ dedupeKey: 'same' })
    await queue({ dedupeKey: 'same', body: 'second' })
    const all = await testDb().prepare(`SELECT body FROM email_outbox`).all<{ body: string }>()
    expect(all.results).toEqual([{ body: 'Body text' }])
  })

  it('puts a claimed row back in the queue if its run never finished', async () => {
    await reset()
    const key = await queue()
    const now = Date.now()
    await testDb().prepare(`UPDATE email_outbox SET status = 'SENDING', claimed_at = ?1`).bind(new Date(now - 11 * MIN).toISOString()).run()
    await deliverOutbox(testDb(), settings, fake(), now)
    expect((await row(key)).status).toBe('SENT')
  })
})

describe('the Resend request', () => {
  const email: OutgoingEmail = { id: 'eml-1', to: 'a@example.com', subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' }

  function fetchReturning(status: number, body: unknown) {
    const calls: { url: string; init: RequestInit }[] = []
    const fn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    return { fn, calls }
  }

  it('posts the email with the key, sender and outbox id as idempotency key', async () => {
    const { fn, calls } = fetchReturning(200, { id: 're_123' })
    expect(await resendSender(settings, fn).send(email)).toEqual({ ok: true, providerId: 're_123' })
    expect(calls[0].url).toBe('https://api.resend.com/emails')
    const headers = calls[0].init.headers as Record<string, string>
    expect(headers).toMatchObject({ authorization: 'Bearer test-key', 'idempotency-key': 'eml-1' })
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ from: settings.from, to: ['a@example.com'], subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' })
  })

  it('sorts Resend’s errors into retry, permanent, quota and setup problems', async () => {
    const kind = async (status: number, body: unknown) => {
      const result = await resendSender(settings, fetchReturning(status, body).fn).send(email)
      return result.ok ? 'ok' : result.kind
    }
    expect(await kind(429, { name: 'rate_limit_exceeded' })).toBe('retry')
    expect(await kind(429, { name: 'daily_quota_exceeded' })).toBe('quota')
    expect(await kind(500, {})).toBe('retry')
    expect(await kind(409, { name: 'concurrent_idempotent_requests' })).toBe('retry')
    expect(await kind(422, { name: 'validation_error', message: 'Invalid `to` field.' })).toBe('permanent')
    expect(await kind(403, { name: 'invalid_from_address' })).toBe('config')
    const offline = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    expect(await resendSender(settings, offline).send(email)).toMatchObject({ ok: false, kind: 'retry' })
    expect(await resendSender({ apiKey: 'k', from: null }, offline).send(email)).toMatchObject({ ok: false, kind: 'config' })
  })
})

describe('the HTML part', () => {
  it('escapes everything and only links http(s) addresses', () => {
    const html = renderHtml('<script>alert(1)</script> & "quotes"\n\nSee https://fadec.example/learn?a=1&b=2')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;')
    expect(html).toContain('<a href="https://fadec.example/learn?a=1&amp;b=2"')
    expect(renderHtml('javascript:alert(1)')).not.toContain('<a href')
  })
})
