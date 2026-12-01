// Type bindings available to every route via `getRequestContext().env`
// (see src/lib/cf.ts). Keep this in sync with wrangler.toml.
interface CloudflareEnv {
  DB: D1Database;
  AI: Ai;
  /** Optional R2 bucket for meal photos (see wrangler.toml / DEPLOY.md). */
  PHOTOS?: R2Bucket;
  AUTH_SECRET?: string;
  AUTH_TRUST_HOST?: string;
  /** Web Push (VAPID) — public key is also sent to the browser. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** Shared secret the scheduler Worker sends to /api/internal/coach-tick. */
  CRON_SECRET?: string;
  /** HMAC pepper for password hashing (secret, >= 32 chars). Never change it after users exist. */
  PASSWORD_PEPPER?: string;
  /** Override the Workers AI model ids without a code change. */
  VISION_MODEL?: string;
  COACH_MODEL?: string;
}
