/*
  /api/admin email routes (M9): the outbox, a test email, sending what is due
  now, and putting a failed email back in the queue. Mounted inside the admin
  app, so its admin check runs first: no session answers 401 and a non-admin
  gets 404.

  Password-link bodies are never returned: the outbox view leaves them out
  and they are cleared once sent.
*/
import { Hono } from 'hono'

import type { EmailStatus } from '../contracts/email'
import type { Caller } from './auth/identity'
import { deliverOutbox, emailOverview, emailSettings, retryEmail } from './email'
import type { Env } from './env'
import { apiError } from './errors'
import { testEmail } from './notifications'

export const emailAdmin = new Hono<{ Bindings: Env; Variables: { admin: Caller } }>()

const STATUSES: EmailStatus[] = ['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED']

emailAdmin.get('/email', async (c) => {
  c.header('cache-control', 'no-store')
  const status = STATUSES.find((s) => s === c.req.query('status')) ?? null
  return c.json(await emailOverview(c.env.DB, emailSettings(c.env), status))
})

/** A test email to the signed-in admin's own address, sent straight away. */
emailAdmin.post('/email/test', async (c) => {
  const { user } = c.get('admin')
  const settings = emailSettings(c.env)
  await testEmail(c.env.DB, settings.mode, user).run()
  const result = await deliverOutbox(c.env.DB, settings)
  return c.json({ result, overview: await emailOverview(c.env.DB, settings, null) }, 201)
})

/** Send what is due now instead of waiting for the next scheduled run. */
emailAdmin.post('/email/send', async (c) => {
  const settings = emailSettings(c.env)
  const result = await deliverOutbox(c.env.DB, settings)
  return c.json({ result, overview: await emailOverview(c.env.DB, settings, null) })
})

emailAdmin.post('/email/:id/retry', async (c) => {
  const settings = emailSettings(c.env)
  const outcome = await retryEmail(c.env.DB, c.req.param('id'))
  if (outcome === 'missing') return apiError(404, 'That email could not be found.')
  if (outcome === 'not-retryable') return apiError(409, 'Only failed or skipped emails can be sent again.')
  if (outcome === 'cleared') return apiError(409, 'This email held a password link, which is not kept. Create a new link from Accounts instead.')
  const result = await deliverOutbox(c.env.DB, settings)
  return c.json({ result, overview: await emailOverview(c.env.DB, settings, null) })
})
