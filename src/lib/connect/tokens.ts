// Personal assistant keys, managed only by the signed-in user.
import { newId } from "@/lib/ids";
import { newAssistantToken, sha256Hex } from "./crypto";
import { MAX_ACTIVE_TOKENS } from "./config";
import { PROPOSE_SCOPES, READ_SCOPES, REPORT_SCOPES, UPGRADE_SCOPES, parseScopes, type Scope } from "./scopes";

/** The one-click default (PRD v1.2): all read scopes + the approved proposal scopes + delivery coordination. */
export const RECOMMENDED_SCOPES: Scope[] = [...READ_SCOPES, ...PROPOSE_SCOPES, ...REPORT_SCOPES];
export const DEFAULT_CONNECTION_NAME = "Instinct";

/**
 * Connection state, derived only from stored columns (no migration):
 * - waiting:  key active, never used successfully yet (last_used_at is NULL)
 * - verified: key active and used successfully at least once (read 200 / proposal 201)
 * - expired / revoked
 * "verified" proves only that this key was used successfully, not who used it.
 */
export type ConnectionStatus = "waiting" | "verified" | "expired" | "revoked";

export function connectionStatus(r: { expires_at: string; last_used_at: string | null; revoked_at: string | null }, now = new Date()): ConnectionStatus {
  if (r.revoked_at) return "revoked";
  if (new Date(r.expires_at).getTime() <= now.getTime()) return "expired";
  return r.last_used_at ? "verified" : "waiting";
}

/** "missing scope read:x" → "read:x"; only scope denials are recorded for a known key. */
/** A refused scope stops being reported once the connection has it (e.g. after "הוספת ההרשאות"). */
function stillMissing(have: Scope[], s: Scope | null): Scope | null {
  return s && !have.includes(s) ? s : null;
}

function scopeFromDetail(detail: string | null): Scope | null {
  const m = /^missing scope ([a-z:]+)$/.exec(detail ?? "");
  const s = m?.[1];
  return s && (READ_SCOPES as readonly string[]).concat(PROPOSE_SCOPES, REPORT_SCOPES).includes(s) ? (s as Scope) : null;
}

// A recorded 403 for this key that happened after its last successful use (one correlated subquery).
const SCOPE_ERROR_SQL = `(SELECT a.detail FROM assistant_actions a
      WHERE a.token_id = t.id AND a.status = 'error' AND a.detail LIKE 'missing scope %'
        AND (t.last_used_at IS NULL OR julianday(a.created_at) > julianday(t.last_used_at))
      ORDER BY a.created_at DESC LIMIT 1) AS scope_error`;

export interface TokenSummary {
  id: string;
  name: string;
  prefix: string;
  scopes: Scope[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: ConnectionStatus;
  /** Scope the assistant was refused (403) since the last successful use, if recorded. */
  missingScope: Scope | null;
  /** How it was made; rows from before migration 0017 are "manual". */
  channel: ConnectionChannel;
}

/** How a connection was made. All channels produce the same kind of connection (this one function). */
export type ConnectionChannel = "manual" | "pairing" | "oauth";

/**
 * THE single place that issues an assistant connection, for every channel (manual key, one-click pairing,
 * and later OAuth/MCP): same table, same scopes model, same limit, same revoke, same audit trail.
 */
export async function createToken(db: D1Database, userId: string, name: string, scopes: Scope[], days: number, now = new Date(), channel: ConnectionChannel = "manual") {
  const active = await db
    .prepare(`SELECT COUNT(*) AS n FROM assistant_tokens WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`)
    .bind(userId, now.toISOString())
    .first<{ n: number }>();
  if (Number(active?.n ?? 0) >= MAX_ACTIVE_TOKENS) return { ok: false as const, code: "TOO_MANY_TOKENS" };
  const { token, prefix } = newAssistantToken();
  const id = newId("atk");
  const expires = new Date(now.getTime() + days * 86400_000).toISOString();
  await db
    .prepare(`INSERT INTO assistant_tokens (id, user_id, name, token_hash, prefix, scopes, expires_at, created_at, channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, userId, name, await sha256Hex(token), prefix, JSON.stringify([...new Set(scopes)]), expires, now.toISOString(), channel)
    .run();
  // The plain key exists only in this return value; it is shown once and never stored.
  return { ok: true as const, id, token, prefix, expiresAt: expires };
}

export async function listTokens(db: D1Database, userId: string, now = new Date()): Promise<TokenSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.name, t.prefix, t.scopes, t.created_at, t.expires_at, t.last_used_at, t.revoked_at, t.channel, ${SCOPE_ERROR_SQL}
         FROM assistant_tokens t WHERE t.user_id = ? ORDER BY t.created_at DESC LIMIT 50`
    )
    .bind(userId)
    .all<{ id: string; name: string; prefix: string; scopes: string; created_at: string; expires_at: string; last_used_at: string | null; revoked_at: string | null; scope_error: string | null; channel: string | null }>();
  return (results ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    scopes: parseScopes(r.scopes),
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    lastUsedAt: r.last_used_at,
    revokedAt: r.revoked_at,
    status: connectionStatus(r, now),
    missingScope: stillMissing(parseScopes(r.scopes), scopeFromDetail(r.scope_error)),
    channel: r.channel === "pairing" || r.channel === "oauth" ? r.channel : "manual",
  }));
}

export interface TokenState {
  status: ConnectionStatus;
  lastUsedAt: string | null;
  createdAt: string;
  missingScope: Scope | null;
}

/** Polling: the state of ONE key, in exactly one D1 query. */
export async function getTokenState(db: D1Database, userId: string, id: string, now = new Date()): Promise<TokenState | null> {
  const r = await db
    .prepare(`SELECT t.scopes, t.created_at, t.expires_at, t.last_used_at, t.revoked_at, ${SCOPE_ERROR_SQL} FROM assistant_tokens t WHERE t.id = ? AND t.user_id = ?`)
    .bind(id, userId)
    .first<{ scopes: string; created_at: string; expires_at: string; last_used_at: string | null; revoked_at: string | null; scope_error: string | null }>();
  if (!r) return null;
  return { status: connectionStatus(r, now), lastUsedAt: r.last_used_at, createdAt: r.created_at, missingScope: stillMissing(parseScopes(r.scopes), scopeFromDetail(r.scope_error)) };
}

/**
 * Explicit permission upgrade chosen by the user (never silent). Adds only UPGRADE_SCOPES to an
 * existing active key. Only the scopes column changes: same key hash, same id, same expiry, and
 * existing permissions are kept as they are. Returns null if the key is not the user's or not active.
 */
export async function addScopes(
  db: D1Database,
  userId: string,
  id: string,
  add: Scope[]
): Promise<{ scopes: Scope[]; added: Scope[]; tokenName: string } | null> {
  const row = await db
    .prepare(`SELECT scopes, name FROM assistant_tokens WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?`)
    .bind(id, userId, new Date().toISOString())
    .first<{ scopes: string; name: string }>();
  if (!row) return null;
  const current = parseScopes(row.scopes);
  const added = [...new Set(add)].filter((s) => (UPGRADE_SCOPES as readonly string[]).includes(s) && !current.includes(s));
  if (added.length === 0) return { scopes: current, added, tokenName: row.name };
  const next = [...current, ...added];
  await db.prepare(`UPDATE assistant_tokens SET scopes = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).bind(JSON.stringify(next), id, userId).run();
  return { scopes: next, added, tokenName: row.name };
}

/** Renames a connection label (only the user's own key). */
export async function renameToken(db: D1Database, userId: string, id: string, name: string): Promise<boolean> {
  const r = await db.prepare(`UPDATE assistant_tokens SET name = ? WHERE id = ? AND user_id = ?`).bind(name, id, userId).run();
  return r.meta.changes === 1;
}

/** Revokes one key. Affects nothing else: not the session, not other keys, not data. */
export async function revokeToken(db: D1Database, userId: string, id: string, now = new Date()): Promise<boolean> {
  const r = await db.prepare(`UPDATE assistant_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).bind(now.toISOString(), id, userId).run();
  return r.meta.changes === 1;
}
