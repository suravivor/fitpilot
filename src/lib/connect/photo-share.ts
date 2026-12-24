// Meal photo → the user's connected assistant → a PENDING proposal (migration 0019).
// Rules (each has a test):
// - created only by the signed-in user after explicit consent (once, or "always" for that one connection);
// - only that connection can list / download it, only while it waits, never after it expired (48 h);
// - the answer is propose_meal with photoShareId: always pending (never chat-confirmed / auto-saved), filed on the
//   share's day and meal, and scaled by the eaten portion; then the image bytes are dropped;
// - disconnecting the assistant or revoking "always" stops access / future sends immediately.
import { newId } from "@/lib/ids";
import type { Scope } from "./scopes";

export const SHARE_TTL_HOURS = 48;
export const SHARE_MAX_BYTES = 1.5 * 1024 * 1024;
const PORTIONS = [1, 0.5, 1 / 3];

export type Serving = "personal" | "shared";
export interface ShareRow {
  id: string;
  user_id: string;
  token_id: string;
  photo_id: string | null;
  content_type: string;
  local_date: string;
  meal_slot: string | null;
  serving: Serving;
  portion: number;
  consent: "once" | "always";
  status: "waiting" | "answered" | "expired" | "cancelled";
  created_at: string;
  expires_at: string;
  fetched_at: string | null;
  proposal_id: string | null;
}
const COLS = `id, user_id, token_id, photo_id, content_type, local_date, meal_slot, serving, portion, consent, status, created_at, expires_at, fetched_at, proposal_id`;

export function normPortion(v: unknown): number {
  const n = Number(v);
  return PORTIONS.find((p) => Math.abs(p - n) < 0.01) ?? 1;
}

/** Drops the bytes of every share that is past its time (lazy cleanup, runs on each access). */
export async function expireShares(db: D1Database, now = new Date()) {
  await db.prepare(`UPDATE photo_shares SET status = 'expired', image = NULL WHERE status = 'waiting' AND expires_at <= ?`).bind(now.toISOString()).run();
}

/** Connections the user can send a photo to: active, not expired, allowed to propose meals. */
export async function shareTargets(db: D1Database, userId: string, now = new Date()) {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.name, t.scopes, COALESCE(p.always, 0) AS always FROM assistant_tokens t
         LEFT JOIN photo_share_prefs p ON p.user_id = t.user_id AND p.token_id = t.id
        WHERE t.user_id = ? AND t.revoked_at IS NULL AND t.expires_at > ? ORDER BY t.created_at DESC`
    )
    .bind(userId, now.toISOString())
    .all<{ id: string; name: string; scopes: string; always: number }>();
  return (results ?? [])
    .filter((t) => (JSON.parse(t.scopes) as Scope[]).includes("propose:meal"))
    .map((t) => ({ id: t.id, name: t.name, always: t.always === 1 }));
}

export class ShareError extends Error {
  constructor(public code: "NO_TARGET" | "TOO_LARGE" | "BAD_TYPE" | "NO_CONSENT") {
    super(code);
  }
}

export async function createShare(
  db: D1Database,
  userId: string,
  input: { tokenId: string; bytes: Uint8Array; contentType: string; date: string; mealSlot: string | null; serving: Serving; portion: number; consent: "once" | "always" | null; photoId?: string | null },
  now = new Date()
): Promise<ShareRow> {
  if (!/^image\/(jpeg|png|webp)$/.test(input.contentType)) throw new ShareError("BAD_TYPE");
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > SHARE_MAX_BYTES) throw new ShareError("TOO_LARGE");
  const target = (await shareTargets(db, userId, now)).find((t) => t.id === input.tokenId);
  if (!target) throw new ShareError("NO_TARGET");
  // No consent on this request and no standing "always" → nothing is sent.
  const consent = input.consent ?? (target.always ? "always" : null);
  if (!consent) throw new ShareError("NO_CONSENT");
  await expireShares(db, now);
  const id = newId("psh");
  const stmts = [
    db
      .prepare(
        `INSERT INTO photo_shares (id, user_id, token_id, photo_id, image, content_type, local_date, meal_slot, serving, portion, consent, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)`
      )
      .bind(id, userId, input.tokenId, input.photoId ?? null, input.bytes, input.contentType, input.date, input.mealSlot, input.serving, normPortion(input.portion), consent, now.toISOString(), new Date(now.getTime() + SHARE_TTL_HOURS * 3600_000).toISOString()),
  ];
  if (input.consent === "always")
    stmts.push(
      db
        .prepare(`INSERT INTO photo_share_prefs (user_id, token_id, always, decided_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id, token_id) DO UPDATE SET always = 1, decided_at = excluded.decided_at`)
        .bind(userId, input.tokenId, now.toISOString())
    );
  await db.batch(stmts);
  return (await db.prepare(`SELECT ${COLS} FROM photo_shares WHERE id = ?`).bind(id).first<ShareRow>())!;
}

/** Stop "always send" for one connection. Effective immediately; past shares are not deleted. */
export async function revokeAlways(db: D1Database, userId: string, tokenId: string, now = new Date()) {
  await db
    .prepare(`INSERT INTO photo_share_prefs (user_id, token_id, always, decided_at) VALUES (?, ?, 0, ?) ON CONFLICT(user_id, token_id) DO UPDATE SET always = 0, decided_at = excluded.decided_at`)
    .bind(userId, tokenId, now.toISOString())
    .run();
}

/** Drops the bytes of every waiting share of a connection (on disconnect). */
export async function cancelSharesForToken(db: D1Database, userId: string, tokenId: string) {
  await db.prepare(`UPDATE photo_shares SET status = 'cancelled', image = NULL WHERE user_id = ? AND token_id = ? AND status = 'waiting'`).bind(userId, tokenId).run();
}

/** What the assistant sees: only ITS waiting shares. */
export async function listWaitingForToken(db: D1Database, userId: string, tokenId: string, now = new Date()): Promise<ShareRow[]> {
  await expireShares(db, now);
  const { results } = await db
    .prepare(`SELECT ${COLS} FROM photo_shares WHERE user_id = ? AND token_id = ? AND status = 'waiting' ORDER BY created_at ASC LIMIT 20`)
    .bind(userId, tokenId)
    .all<ShareRow>();
  return results ?? [];
}

export async function countWaitingForToken(db: D1Database, userId: string, tokenId: string, now = new Date()): Promise<number> {
  const r = await db
    .prepare(`SELECT COUNT(*) AS n FROM photo_shares WHERE user_id = ? AND token_id = ? AND status = 'waiting' AND expires_at > ?`)
    .bind(userId, tokenId, now.toISOString())
    .first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/** The image, for the one connection it was sent to, while it waits. */
export async function readShareImage(db: D1Database, userId: string, tokenId: string, shareId: string, now = new Date()): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
  await expireShares(db, now);
  const r = await db
    .prepare(`SELECT image, content_type FROM photo_shares WHERE id = ? AND user_id = ? AND token_id = ? AND status = 'waiting' AND image IS NOT NULL`)
    .bind(shareId, userId, tokenId)
    .first<{ image: ArrayBuffer | number[]; content_type: string }>();
  if (!r) return null;
  await db.prepare(`UPDATE photo_shares SET fetched_at = COALESCE(fetched_at, ?) WHERE id = ?`).bind(now.toISOString(), shareId).run();
  const bytes = r.image instanceof ArrayBuffer ? r.image : new Uint8Array(r.image as number[]).buffer;
  return { bytes, contentType: r.content_type };
}

/** The waiting share a proposal answers (same user, same connection), or null. */
export async function shareForAnswer(db: D1Database, userId: string, tokenId: string, shareId: string, now = new Date()): Promise<ShareRow | null> {
  await expireShares(db, now);
  return (await db.prepare(`SELECT ${COLS} FROM photo_shares WHERE id = ? AND user_id = ? AND token_id = ? AND status = 'waiting'`).bind(shareId, userId, tokenId).first<ShareRow>()) ?? null;
}

export function markAnsweredStatement(db: D1Database, shareId: string, proposalId: string) {
  return db.prepare(`UPDATE photo_shares SET status = 'answered', proposal_id = ?, image = NULL WHERE id = ? AND status = 'waiting'`).bind(proposalId, shareId);
}

/** Scales an assistant's whole-plate estimate to what the user ate (grams and any manual totals). */
export function scaleItems<T extends { grams: number; manual?: { calories: number; protein: number; carbs: number; fat: number; alcohol?: number } | null }>(items: T[], portion: number): T[] {
  if (!(portion > 0 && portion < 1)) return items;
  const r = (n: number) => Math.round(n * portion * 10) / 10;
  return items.map((it) => ({
    ...it,
    grams: Math.max(1, Math.round(it.grams * portion)),
    manual: it.manual ? { ...it.manual, calories: r(it.manual.calories), protein: r(it.manual.protein), carbs: r(it.manual.carbs), fat: r(it.manual.fat), ...(it.manual.alcohol != null ? { alcohol: r(it.manual.alcohol) } : {}) } : it.manual,
  }));
}
