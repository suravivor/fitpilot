// Assistant key authentication. A key identifies exactly one user; there is no
// parameter anywhere that lets a caller choose another user.
import { sha256Hex, TOKEN_PREFIX } from "./crypto";
import { parseScopes, type Scope } from "./scopes";
import { RATE_LIMIT_PER_MINUTE } from "./config";
import { clientIp, isLimited, recordFailure } from "@/lib/ratelimit";

export interface AssistantToken {
  id: string;
  userId: string;
  name: string;
  scopes: Scope[];
  expiresAt: string;
}

const KEY_RE = new RegExp(`^Bearer (${TOKEN_PREFIX}[A-Za-z0-9_-]{43})$`);

/** Only `Authorization: Bearer fpc_…` is accepted — never a query string or body. */
export function assistantKeyFrom(header: string | null | undefined): string | null {
  const m = KEY_RE.exec((header ?? "").trim());
  return m ? m[1] : null;
}

const ipLimit = (ip: string | null) => (ip ? [{ key: `connect-ip:${ip}`, max: 20 }] : []);

export type AuthOutcome = { ok: true; token: AssistantToken } | { ok: false; status: 401 | 429 };

/** Resolves the key; unknown, revoked and expired keys are indistinguishable (401). */
export async function authenticate(db: D1Database, req: Request, now = new Date()): Promise<AuthOutcome> {
  const ip = clientIp(req);
  const limits = ipLimit(ip);
  if (limits.length && (await isLimited(db, limits))) return { ok: false, status: 429 };
  const key = assistantKeyFrom(req.headers.get("authorization"));
  const row = key
    ? await db
        .prepare(`SELECT id, user_id, name, scopes, expires_at, revoked_at FROM assistant_tokens WHERE token_hash = ?`)
        .bind(await sha256Hex(key))
        .first<{ id: string; user_id: string; name: string; scopes: string; expires_at: string; revoked_at: string | null }>()
    : null;
  if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= now.getTime()) {
    if (limits.length) await recordFailure(db, limits);
    return { ok: false, status: 401 };
  }
  return { ok: true, token: { id: row.id, userId: row.user_id, name: row.name, scopes: parseScopes(row.scopes), expiresAt: row.expires_at } };
}

/**
 * Per-key rate limit stored in D1 (Edge memory is not shared between requests).
 * One batch = one D1 query: count this request, stamp last use, prune old windows.
 */
export async function consumeRate(db: D1Database, tokenId: string, now = new Date()): Promise<{ allowed: boolean; count: number }> {
  const minute = Math.floor(now.getTime() / 60000);
  const [counted] = await db.batch([
    db
      .prepare(
        `INSERT INTO assistant_rate_limits (token_id, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT (token_id, window_start) DO UPDATE SET count = count + 1
         RETURNING count`
      )
      .bind(tokenId, minute),
    db.prepare(`DELETE FROM assistant_rate_limits WHERE token_id = ? AND window_start < ?`).bind(tokenId, minute - 5),
  ]);
  const count = Number((counted.results?.[0] as { count?: number } | undefined)?.count ?? 1);
  return { allowed: count <= RATE_LIMIT_PER_MINUTE, count };
}

/**
 * Marks a key as successfully used. Called ONLY on success paths of an authorised tool
 * (read → 200, propose → 201 created), batched with the success audit row, so a
 * failed request (401/403/4xx/5xx), the probe or public endpoints never count as verification.
 */
export function markUsedStatement(db: D1Database, tokenId: string, now = new Date()): D1PreparedStatement {
  return db.prepare(`UPDATE assistant_tokens SET last_used_at = ? WHERE id = ?`).bind(now.toISOString(), tokenId);
}

export function hasScope(t: AssistantToken, s: Scope): boolean {
  return t.scopes.includes(s);
}
