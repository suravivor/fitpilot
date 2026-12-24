// One-click assistant connection (migration 0017).
// The signed-in user taps "connect" → a short one-time code → one tap sends it to the assistant (prefilled
// WhatsApp message) → the assistant exchanges it ONCE at POST /api/connect/v1/pair for an ordinary assistant
// key that it keeps in its own Vault. The user never sees or copies a key.
//
// Safety properties (each one has a test):
// - the plain code is never stored (only sha256 of the normalised code);
// - single use: the exchange is one atomic UPDATE … WHERE redeemed_at IS NULL … RETURNING, so two parallel
//   exchanges of the same code can never both get a key;
// - short-lived (10 minutes), cancellable, and a new code cancels the user's previous unused one;
// - the key it becomes has the MINIMAL default permissions (PAIRING_DEFAULT_SCOPES) and is an ordinary
//   assistant_tokens row: proposals still need approval in the app, and "disconnect" (revoke) is immediate.
import { newId } from "@/lib/ids";
import { sha256Hex } from "./crypto";
import { createToken } from "./tokens";
import { MAX_ACTIVE_TOKENS, DEFAULT_TOKEN_DAYS } from "./config";
import { parseScopes, PAIRING_DEFAULT_SCOPES, type Scope } from "./scopes";
import { auditStatement } from "./audit";

export const PAIRING_TTL_MINUTES = 10;
/** No 0/O, 1/I/L: a code read aloud or typed from a screen is not misread. 31 symbols × 8 ≈ 39.6 bits. */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;
/** Failed exchanges per IP per 15 minutes. With ~40-bit codes that live 10 minutes, guessing is infeasible. */
export const PAIR_IP_MAX_FAILURES = 10;

/** Uniform random code (rejection sampling, no modulo bias), shown as XXXX-XXXX. */
export function newPairingCode(): string {
  const out: string[] = [];
  const limit = 256 - (256 % CODE_ALPHABET.length); // 248
  while (out.length < CODE_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < limit && out.length < CODE_LENGTH) out.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
    }
  }
  return `${out.slice(0, 4).join("")}-${out.slice(4).join("")}`;
}

/** "k7m4 qx9p", "K7M4-QX9P" → "K7M4QX9P"; anything that is not a well-formed code → null. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== CODE_LENGTH) return null;
  for (const c of s) if (!CODE_ALPHABET.includes(c)) return null;
  return s;
}

const hashCode = (normalised: string) => sha256Hex(`fitpilot-pair:${normalised}`);

export type PairingStatus = "pending" | "connected" | "expired" | "cancelled" | "revoked";

export interface PairingState {
  id: string;
  status: PairingStatus;
  name: string;
  scopes: Scope[];
  expiresAt: string;
  redeemedAt: string | null;
  tokenId: string | null;
  /** First successful tool call with the new key (e.g. get_briefing), null until then. */
  lastUsedAt: string | null;
}

export async function createPairing(
  db: D1Database,
  userId: string,
  opts: { name: string; scopes?: Scope[]; days?: number },
  now = new Date()
): Promise<{ ok: true; id: string; code: string; expiresAt: string; scopes: Scope[] } | { ok: false; code: "TOO_MANY_TOKENS" }> {
  const active = await db
    .prepare(`SELECT COUNT(*) AS n FROM assistant_tokens WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`)
    .bind(userId, now.toISOString())
    .first<{ n: number }>();
  if (Number(active?.n ?? 0) >= MAX_ACTIVE_TOKENS) return { ok: false, code: "TOO_MANY_TOKENS" };
  const code = newPairingCode();
  const id = newId("pair");
  const scopes = [...new Set(opts.scopes?.length ? opts.scopes : PAIRING_DEFAULT_SCOPES)];
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MINUTES * 60_000).toISOString();
  await db.batch([
    // At most one live code per user: a new tap cancels the previous unused code.
    db.prepare(`UPDATE connect_pairings SET cancelled_at = ? WHERE user_id = ? AND redeemed_at IS NULL AND cancelled_at IS NULL`).bind(now.toISOString(), userId),
    db
      .prepare(`INSERT INTO connect_pairings (id, user_id, code_hash, name, scopes, token_days, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, userId, await hashCode(normalizeCode(code)!), opts.name, JSON.stringify(scopes), opts.days ?? DEFAULT_TOKEN_DAYS, now.toISOString(), expiresAt),
    auditStatement(db, { userId, tokenId: null, tokenName: opts.name, tool: "pair_create", kind: "token", status: "ok" }),
  ]);
  // The plain code exists only in this return value (shown to the user, sent by them to their assistant).
  return { ok: true, id, code, expiresAt, scopes };
}

type Row = {
  id: string;
  name: string;
  scopes: string;
  expires_at: string;
  redeemed_at: string | null;
  cancelled_at: string | null;
  token_id: string | null;
  t_revoked: string | null;
  t_expires: string | null;
  t_used: string | null;
};

export function pairingStatus(r: Pick<Row, "expires_at" | "redeemed_at" | "cancelled_at" | "token_id" | "t_revoked" | "t_expires">, now = new Date()): PairingStatus {
  if (r.redeemed_at && r.token_id) {
    if (r.t_revoked || (r.t_expires && new Date(r.t_expires).getTime() <= now.getTime())) return "revoked";
    return "connected";
  }
  if (r.cancelled_at) return "cancelled";
  if (new Date(r.expires_at).getTime() <= now.getTime()) return "expired";
  return "pending";
}

/** Polling from the app: one D1 query, only the user's own pairing. */
export async function getPairing(db: D1Database, userId: string, id: string, now = new Date()): Promise<PairingState | null> {
  const r = await db
    .prepare(
      `SELECT p.id, p.name, p.scopes, p.expires_at, p.redeemed_at, p.cancelled_at, p.token_id,
              t.revoked_at AS t_revoked, t.expires_at AS t_expires, t.last_used_at AS t_used
         FROM connect_pairings p LEFT JOIN assistant_tokens t ON t.id = p.token_id AND t.user_id = p.user_id
        WHERE p.id = ? AND p.user_id = ?`
    )
    .bind(id, userId)
    .first<Row>();
  if (!r) return null;
  return {
    id: r.id,
    status: pairingStatus(r, now),
    name: r.name,
    scopes: parseScopes(r.scopes),
    expiresAt: r.expires_at,
    redeemedAt: r.redeemed_at,
    tokenId: r.token_id,
    lastUsedAt: r.t_used,
  };
}

/** Cancels an unused code (the user closed the screen or tapped cancel). A used code is not affected. */
export async function cancelPairing(db: D1Database, userId: string, id: string, now = new Date()): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE connect_pairings SET cancelled_at = ? WHERE id = ? AND user_id = ? AND redeemed_at IS NULL AND cancelled_at IS NULL`)
    .bind(now.toISOString(), id, userId)
    .run();
  return r.meta.changes === 1;
}

export type RedeemResult =
  | { ok: true; userId: string; tokenId: string; token: string; name: string; scopes: Scope[]; expiresAt: string }
  | { ok: false; code: "INVALID_CODE" | "TOO_MANY_TOKENS" };

/**
 * The assistant's one-time exchange. Unknown, malformed, expired, cancelled and already-used codes are
 * indistinguishable (INVALID_CODE). The claim is a single atomic UPDATE, so exactly one caller wins a code.
 */
/** The assistant's display name (e.g. "אודיה"), so approval screens say who it is rather than the platform name. */
export function cleanAssistantName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
  return s.length >= 1 ? s : null;
}

export async function redeemPairing(db: D1Database, rawCode: unknown, now = new Date(), assistantName?: unknown): Promise<RedeemResult> {
  const norm = normalizeCode(rawCode);
  if (!norm) return { ok: false, code: "INVALID_CODE" };
  const claimed = await db
    .prepare(
      `UPDATE connect_pairings SET redeemed_at = ?
        WHERE code_hash = ? AND redeemed_at IS NULL AND cancelled_at IS NULL AND expires_at > ?
        RETURNING id, user_id, name, scopes, token_days`
    )
    .bind(now.toISOString(), await hashCode(norm), now.toISOString())
    .first<{ id: string; user_id: string; name: string; scopes: string; token_days: number }>();
  if (!claimed) return { ok: false, code: "INVALID_CODE" };
  const scopes = parseScopes(claimed.scopes);
  // The name the user chose stays; the platform default ("Instinct") gives way to the assistant's own name.
  const name = claimed.name === "Instinct" ? cleanAssistantName(assistantName) ?? claimed.name : claimed.name;
  const t = await createToken(db, claimed.user_id, name, scopes, Number(claimed.token_days), now, "pairing");
  if (!t.ok) {
    // Hand the code back (still within its 10 minutes) so the user can free a slot and the assistant can retry.
    await db.prepare(`UPDATE connect_pairings SET redeemed_at = NULL WHERE id = ? AND token_id IS NULL`).bind(claimed.id).run();
    return { ok: false, code: "TOO_MANY_TOKENS" };
  }
  await db.batch([
    db.prepare(`UPDATE connect_pairings SET token_id = ? WHERE id = ?`).bind(t.id, claimed.id),
    auditStatement(db, { userId: claimed.user_id, tokenId: t.id, tokenName: name, tool: "pair_redeem", kind: "token", status: "ok" }),
  ]);
  return { ok: true, userId: claimed.user_id, tokenId: t.id, token: t.token, name, scopes, expiresAt: t.expiresAt };
}
