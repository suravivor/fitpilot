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
  /** "on" = optional AI review of coach decisions on the existing AI binding (default off). */
  COACH_AI_DECISIONS?: string;
  /** Comma-separated owner e-mails allowed into /admin. */
  ADMIN_EMAILS?: string;
  /** FitPilot Connect (optional assistant access). OFF unless exactly "true". */
  CONNECT_ENABLED?: string;
  /** Optional, NOT secret: the assistant's WhatsApp number (digits) so the one-click message opens that chat directly. */
  CONNECT_ASSISTANT_WHATSAPP?: string;
  /** Temporary Bearer probe: SHA-256 hex of the probe token, and its ISO expiry. */
  CONNECT_PROBE_SHA256?: string;
  CONNECT_PROBE_EXPIRES?: string;
  /** Local testing only: adds an x-fitpilot-d1-queries header to Connect responses. */
  CONNECT_DEBUG?: string;
  /** Sign in with Google (link to an existing account). Optional — the buttons stay hidden until both are set. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** "on" only after the Google project sends auth_time (In production + Verified + Session age claims). Default: off. */
  GOOGLE_REAUTH_DELETE?: string;
  /** Sign in with Apple. Services ID, Team ID, Key ID and the .p8 private key (PEM). Optional. */
  APPLE_SERVICES_ID?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_PRIVATE_KEY?: string;
}
