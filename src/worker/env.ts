/** Bindings and variables the Worker reads. Set per environment in wrangler.jsonc. */
export type Env = {
  ASSETS: Fetcher
  DB: D1Database
  /**
   * "true" writes the demo catalogue, students, teachers and their demo
   * accounts into this environment's database. "true" for local and staging,
   * "false" for production. Missing means off.
   */
  SEED_DEMO?: string
  /**
   * The R2 bucket for uploaded files. Simulated locally. Optional so an
   * environment without a bucket fails closed (503 on file routes) instead
   * of failing to start.
   */
  FILES?: R2Bucket
  /**
   * How email leaves this environment: "log" prints it to the Worker log
   * (local development), "resend" sends it through Resend, "off" keeps each
   * email on record as skipped. Missing means off.
   */
  EMAIL_MODE?: string
  /** The From address, such as "FADEC <no-reply@your-domain>". Required for "resend". */
  EMAIL_FROM?: string
  /** Most emails sent in any 24 hours. Defaults to 100, Resend's free daily limit. */
  EMAIL_DAILY_CAP?: string
  /**
   * The site's own address, such as "https://fadec.example", for links in
   * emails the cron queues with no request to read it from (quiz results that
   * appear when a quiz closes). Without it the cron leaves those to the next
   * request that reads the quiz.
   */
  APP_ORIGIN?: string
  /** Secret, set with `wrangler secret put RESEND_API_KEY`. Never in wrangler.jsonc. */
  RESEND_API_KEY?: string
}
