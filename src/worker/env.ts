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
}
