// Simple failed-attempt limiter backed by D1 (table auth_attempts, migration 0007).
// Checked BEFORE the password hash is computed, so a locked-out attacker
// costs almost no CPU. Each check and each record is a single D1 query
// (db.batch counts as one), which matters on the Free plan's 50 queries per request.

export interface Limit {
  key: string;
  max: number;
}

export const WINDOW_SECONDS = 15 * 60;
export const EMAIL_MAX_FAILURES = 5;
export const IP_MAX_FAILURES = 20;
export const DELETE_MAX_FAILURES = 5;

export function loginLimits(email: string, ip: string | null): Limit[] {
  const out: Limit[] = [{ key: `email:${email.trim().toLowerCase()}`, max: EMAIL_MAX_FAILURES }];
  if (ip) out.push({ key: `ip:${ip}`, max: IP_MAX_FAILURES });
  return out;
}

export function clientIp(req: Request | undefined | null): string | null {
  // Set by Cloudflare's edge; not spoofable by the client on Cloudflare.
  return req?.headers?.get?.("cf-connecting-ip") ?? null;
}

const nowSec = () => Math.floor(Date.now() / 1000);

/** True when any of the limits has reached its maximum within the window. */
export async function isLimited(db: D1Database, limits: Limit[], now = nowSec()): Promise<boolean> {
  if (!limits.length) return false;
  const since = now - WINDOW_SECONDS;
  const sql = limits.map(() => `SELECT ? AS k, COUNT(*) AS n FROM auth_attempts WHERE key = ? AND created_at > ?`).join(" UNION ALL ");
  const args = limits.flatMap((l) => [l.key, l.key, since]);
  let results: { k: string; n: number }[] | undefined;
  try {
    ({ results } = await db.prepare(sql).bind(...args).all<{ k: string; n: number }>());
  } catch (e) {
    // Fail open (sign-in keeps working) but loudly: usually migration 0007 is missing.
    // scripts/preview-check.mjs fails when the lockout does not engage.
    console.error("[ratelimit] check failed — is migration 0007 applied?", e);
    return false;
  }
  const max = new Map(limits.map((l) => [l.key, l.max]));
  return (results ?? []).some((r) => Number(r.n) >= (max.get(r.k) ?? Infinity));
}

/** Records one failure for every key and prunes rows older than a day — one D1 query. */
export async function recordFailure(db: D1Database, limits: Limit[], now = nowSec()): Promise<void> {
  const stmts = limits.map((l) => db.prepare(`INSERT INTO auth_attempts (key, created_at) VALUES (?, ?)`).bind(l.key, now));
  stmts.push(db.prepare(`DELETE FROM auth_attempts WHERE created_at < ?`).bind(now - 86_400));
  await db.batch(stmts).catch((e) => console.error("[ratelimit] record failed — is migration 0007 applied?", e));
}

/** Clears failures for a key after a success (the IP key is left to expire). */
export async function clearFailures(db: D1Database, key: string): Promise<void> {
  await db.prepare(`DELETE FROM auth_attempts WHERE key = ?`).bind(key).run().catch(() => {});
}
