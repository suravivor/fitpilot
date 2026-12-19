// Coach persistence: messages (chat + proactive), memory, commitments,
// habits, notifications and push subscriptions.
import { newId } from "../ids";

// ── Messages ─────────────────────────────────────────────────────────────

export type MessageKind = "chat" | "morning" | "evening" | "nudge" | "weekly" | "accountability" | "milestone";

export interface CoachMessage {
  id: string;
  role: "user" | "coach";
  kind: MessageKind;
  body: string;
  data_json: string | null;
  read_at: string | null;
  created_at: string;
  /** Learning coach (0013): the recommendation this message carries, if any. */
  rec_id?: string | null;
  rec_status?: string | null;
}

/** Inserts unless a message with the same dedupe key exists. Returns null on duplicate. */
export async function addMessage(
  db: D1Database,
  userId: string,
  m: { role: "user" | "coach"; kind: MessageKind; body: string; data?: unknown; dedupeKey?: string | null; read?: boolean }
): Promise<CoachMessage | null> {
  const id = newId("cm");
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO coach_messages (id, user_id, role, kind, body, data_json, dedupe_key, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      userId,
      m.role,
      m.kind,
      m.body.slice(0, 4000),
      m.data ? JSON.stringify(m.data).slice(0, 6000) : null,
      m.dedupeKey ?? null,
      m.role === "user" || m.read ? new Date().toISOString() : null
    )
    .run();
  if ((res.meta?.changes ?? 0) === 0) return null;
  return db.prepare(`SELECT * FROM coach_messages WHERE id = ?`).bind(id).first<CoachMessage>();
}

export async function listMessages(db: D1Database, userId: string, limit = 50, before?: string): Promise<CoachMessage[]> {
  const args = before ? [userId, before, limit] : [userId, limit];
  const where = `WHERE m.user_id = ? ${before ? "AND m.created_at < ?" : ""} ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`;
  let rows: CoachMessage[];
  try {
    const { results } = await db
      .prepare(
        `SELECT m.id, m.role, m.kind, m.body, m.data_json, m.read_at, m.created_at, r.id AS rec_id, r.status AS rec_status
           FROM coach_messages m LEFT JOIN coach_recommendations r ON r.user_id = m.user_id AND r.event_id = m.dedupe_key ${where}`
      )
      .bind(...args)
      .all<CoachMessage>();
    rows = results ?? [];
  } catch {
    // Before migration 0013: same list, without recommendation state.
    const { results } = await db.prepare(`SELECT m.id, m.role, m.kind, m.body, m.data_json, m.read_at, m.created_at FROM coach_messages m ${where}`).bind(...args).all<CoachMessage>();
    rows = results ?? [];
  }
  return rows.reverse();
}

/**
 * Real unread coach messages for the badge: not opened in the app AND not already delivered to the user by
 * their assistant (e.g. on WhatsApp — reported with report_delivery). Chat replies are created read (the user
 * is in the conversation). A database without 0016 falls back to the plain count.
 */
export async function unreadCount(db: D1Database, userId: string): Promise<number> {
  try {
    const r = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM coach_messages m
          WHERE m.user_id = ? AND m.role = 'coach' AND m.read_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM delivery_claims c WHERE c.user_id = m.user_id AND c.event_id = m.dedupe_key AND c.status = 'delivered' AND c.channel = 'assistant')`
      )
      .bind(userId)
      .first<{ n: number }>();
    return Number(r?.n ?? 0);
  } catch {
    const r = await db.prepare(`SELECT COUNT(*) AS n FROM coach_messages WHERE user_id = ? AND role = 'coach' AND read_at IS NULL`).bind(userId).first<{ n: number }>();
    return Number(r?.n ?? 0);
  }
}

export async function markAllRead(db: D1Database, userId: string) {
  await db.prepare(`UPDATE coach_messages SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`).bind(userId).run();
}

export async function messageKeysSince(db: D1Database, userId: string, sinceIso: string): Promise<Set<string>> {
  const { results } = await db
    .prepare(`SELECT dedupe_key FROM coach_messages WHERE user_id = ? AND dedupe_key IS NOT NULL AND created_at >= ?`)
    .bind(userId, sinceIso)
    .all<{ dedupe_key: string }>();
  return new Set((results ?? []).map((r) => r.dedupe_key));
}

// ── Memory ───────────────────────────────────────────────────────────────

export interface MemoryItem {
  id: string;
  kind: "preference" | "constraint" | "note" | "decision";
  content: string;
  source: string;
  created_at: string;
  // 0015 — NULL on every memory saved before it (= always in effect, as before).
  starts_at?: string | null;
  expires_at?: string | null;
  domains?: string | null; // JSON array
  approval?: "user" | "auto_policy" | null;
}

/** Provenance + validity for assistant context (0015). Omitted = the pre-0015 row shape. */
export interface MemoryMeta {
  startsAt?: string | null;
  expiresAt?: string | null;
  domains?: string[] | null;
  approval: "user" | "auto_policy";
  originTokenId: string;
  proposalId: string;
  receivedAt: string;
}

/**
 * Active memories. `effective` (the coach's own view) = already started and not expired;
 * otherwise (the settings list) = not expired, future ones included. Rows without
 * starts_at/expires_at (everything before 0015) always pass, exactly as before.
 */
export async function listMemory(db: D1Database, userId: string, opts: { now?: Date; effective?: boolean } = {}): Promise<MemoryItem[]> {
  const now = (opts.now ?? new Date()).toISOString();
  const startCond = opts.effective ? `AND (starts_at IS NULL OR starts_at <= ?)` : "";
  const { results } = await db
    .prepare(
      `SELECT id, kind, content, source, created_at, starts_at, expires_at, domains, approval FROM coach_memory
        WHERE user_id = ? AND active = 1 AND (expires_at IS NULL OR expires_at > ?) ${startCond}
        ORDER BY created_at DESC LIMIT 40`
    )
    .bind(...(opts.effective ? [userId, now, now] : [userId, now]))
    .all<MemoryItem>();
  return results ?? [];
}

/** INSERT for a memory row; with meta it carries the 0015 provenance/validity columns. */
export function memoryInsert(db: D1Database, id: string, userId: string, kind: MemoryItem["kind"], text: string, source: string, meta?: MemoryMeta) {
  if (!meta) return db.prepare(`INSERT INTO coach_memory (id, user_id, kind, content, source) VALUES (?, ?, ?, ?, ?)`).bind(id, userId, kind, text, source);
  return db
    .prepare(
      `INSERT INTO coach_memory (id, user_id, kind, content, source, starts_at, expires_at, domains, approval, origin_token_id, proposal_id, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(id, userId, kind, text, source, meta.startsAt ?? null, meta.expiresAt ?? null, meta.domains?.length ? JSON.stringify(meta.domains) : null, meta.approval, meta.originTokenId, meta.proposalId, meta.receivedAt);
}

/** An identical, still-valid memory (same text and same window), or null. */
export async function sameMemory(db: D1Database, userId: string, text: string, meta?: Pick<MemoryMeta, "startsAt" | "expiresAt">) {
  if (!meta) return db.prepare(`SELECT id FROM coach_memory WHERE user_id = ? AND active = 1 AND content = ?`).bind(userId, text).first<{ id: string }>();
  return db
    .prepare(`SELECT id FROM coach_memory WHERE user_id = ? AND active = 1 AND content = ? AND starts_at IS ? AND expires_at IS ?`)
    .bind(userId, text, meta.startsAt ?? null, meta.expiresAt ?? null)
    .first<{ id: string }>();
}

export async function addMemory(db: D1Database, userId: string, kind: MemoryItem["kind"], content: string, source: string, meta?: MemoryMeta) {
  const text = content.trim().slice(0, 300);
  if (!text) return null;
  // Same text already remembered (and, for structured context, the same window) → don't duplicate.
  const dup = await sameMemory(db, userId, text, meta);
  if (dup) return meta ? dup.id : null;
  const id = newId("mem");
  await memoryInsert(db, id, userId, kind, text, source, meta).run();
  return id;
}

export async function forgetMemory(db: D1Database, userId: string, id: string): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE coach_memory SET active = 0, updated_at = datetime('now') WHERE id = ? AND user_id = ?`)
    .bind(id, userId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

// ── Commitments ──────────────────────────────────────────────────────────

export type CommitmentKind = "workouts_per_week" | "weigh_ins_per_week" | "log_days_per_week";

export async function listCommitments(db: D1Database, userId: string) {
  const { results } = await db
    .prepare(`SELECT id, kind, target_value, created_at FROM commitments WHERE user_id = ? AND active = 1`)
    .bind(userId)
    .all<{ id: string; kind: CommitmentKind; target_value: number; created_at: string }>();
  return results ?? [];
}

export async function setCommitment(db: D1Database, userId: string, kind: CommitmentKind, target: number | null) {
  const stmts = [
    db.prepare(`UPDATE commitments SET active = 0, ended_at = datetime('now') WHERE user_id = ? AND kind = ? AND active = 1`).bind(userId, kind),
  ];
  if (target != null && target > 0)
    stmts.push(db.prepare(`INSERT INTO commitments (id, user_id, kind, target_value) VALUES (?, ?, ?, ?)`).bind(newId("cmt"), userId, kind, target));
  await db.batch(stmts);
}

// ── Habits ───────────────────────────────────────────────────────────────

export interface HabitLog {
  local_date: string;
  water_ml: number | null;
  sleep_hours: number | null;
  energy: number | null;
  hunger: number | null;
  mood: number | null;
  soreness: number | null;
}

export async function getHabits(db: D1Database, userId: string, from: string, to: string): Promise<HabitLog[]> {
  const { results } = await db
    .prepare(`SELECT local_date, water_ml, sleep_hours, energy, hunger, mood, soreness FROM habit_logs WHERE user_id = ? AND local_date BETWEEN ? AND ? ORDER BY local_date ASC`)
    .bind(userId, from, to)
    .all<HabitLog>();
  return results ?? [];
}

export async function upsertHabits(
  db: D1Database,
  userId: string,
  day: string,
  patch: Partial<Omit<HabitLog, "local_date">> & { addWaterMl?: number }
) {
  await db
    .prepare(`INSERT OR IGNORE INTO habit_logs (id, user_id, local_date) VALUES (?, ?, ?)`)
    .bind(newId("hab"), userId, day)
    .run();
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const k of ["water_ml", "sleep_hours", "energy", "hunger", "mood", "soreness"] as const) {
    if (patch[k] !== undefined) {
      sets.push(`${k} = ?`);
      vals.push(patch[k]);
    }
  }
  if (patch.addWaterMl) {
    sets.push(`water_ml = MAX(0, MIN(10000, COALESCE(water_ml, 0) + ?))`);
    vals.push(patch.addWaterMl);
  }
  if (sets.length)
    await db
      .prepare(`UPDATE habit_logs SET ${sets.join(", ")}, updated_at = datetime('now') WHERE user_id = ? AND local_date = ?`)
      .bind(...vals, userId, day)
      .run();
  return (await getHabits(db, userId, day, day))[0] ?? null;
}

// ── Notifications & push subscriptions ──────────────────────────────────

export interface PushSub {
  id: string;
  endpoint: string;
  p256dh: string | null;
  auth: string | null;
}

export async function listPushSubs(db: D1Database, userId: string): Promise<PushSub[]> {
  const { results } = await db
    .prepare(`SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ? AND failure_count < 5`)
    .bind(userId)
    .all<PushSub>();
  return results ?? [];
}

export async function savePushSub(db: D1Database, userId: string, s: { endpoint: string; p256dh: string; auth: string; userAgent?: string | null }) {
  // An endpoint is unique per browser; re-subscribing moves it to this user.
  await db
    .prepare(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
         user_agent = excluded.user_agent, failure_count = 0`
    )
    .bind(newId("ps"), userId, s.endpoint, s.p256dh, s.auth, s.userAgent?.slice(0, 200) ?? null)
    .run();
}

export async function deletePushSub(db: D1Database, userId: string, endpoint: string) {
  await db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`).bind(userId, endpoint).run();
}

export async function markPushResult(db: D1Database, subId: string, ok: boolean, gone: boolean) {
  if (gone) await db.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).bind(subId).run();
  else if (ok) await db.prepare(`UPDATE push_subscriptions SET failure_count = 0, last_success_at = datetime('now') WHERE id = ?`).bind(subId).run();
  else await db.prepare(`UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE id = ?`).bind(subId).run();
}

/** Reserve a notification slot. Returns null if this dedupe key was already used. */
export async function reserveNotification(
  db: D1Database,
  userId: string,
  n: { kind: string; title: string; body: string; url: string; dedupeKey: string }
): Promise<string | null> {
  const id = newId("ntf");
  const res = await db
    .prepare(`INSERT OR IGNORE INTO notifications (id, user_id, kind, title, body, url, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, userId, n.kind, n.title.slice(0, 120), n.body.slice(0, 500), n.url, n.dedupeKey)
    .run();
  return (res.meta?.changes ?? 0) > 0 ? id : null;
}

export async function setNotificationStatus(db: D1Database, id: string, status: "SENT" | "FAILED" | "SKIPPED" | "NO_SUBSCRIPTION", error?: string | null) {
  await db
    .prepare(
      `UPDATE notifications SET status = ?, error = ?, attempts = attempts + 1, sent_at = CASE WHEN ? = 'SENT' THEN datetime('now') ELSE sent_at END WHERE id = ?`
    )
    .bind(status, error?.slice(0, 300) ?? null, status, id)
    .run();
}

/** First tap on a notification. Returns false for someone else's / unknown / already-opened notification. */
export async function markPushOpened(db: D1Database, userId: string, nid: string): Promise<boolean> {
  try {
    const row = await db
      .prepare(`UPDATE notifications SET opened_at = datetime('now') WHERE id = ? AND user_id = ? AND opened_at IS NULL RETURNING dedupe_key`)
      .bind(nid, userId)
      .first<{ dedupe_key: string }>();
    if (!row) return false;
    await db.prepare(`UPDATE coach_messages SET read_at = datetime('now') WHERE user_id = ? AND dedupe_key = ? AND read_at IS NULL`).bind(userId, row.dedupe_key).run();
    return true;
  } catch {
    return false; // before migration 0013
  }
}

export async function sentPushCountSince(db: D1Database, userId: string, sinceIso: string): Promise<number> {
  const r = await db
    .prepare(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND status = 'SENT' AND created_at >= ?`)
    .bind(userId, sinceIso)
    .first<{ n: number }>();
  return Number(r?.n ?? 0);
}

export async function listNotifications(db: D1Database, userId: string, limit = 30) {
  const { results } = await db
    .prepare(`SELECT id, kind, title, body, url, status, created_at, sent_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`)
    .bind(userId, limit)
    .all();
  return results ?? [];
}

export interface PushStatus {
  devices: number;
  activeDevices: number;
  thisDevice: "registered" | "failing" | "missing" | null;
  lastSuccessAt: string | null;
  lastNotification: { kind: string; status: string; error: string | null; createdAt: string } | null;
}

/** Read-only Push diagnostics for one user (and, optionally, this browser's endpoint). One batch. */
export async function pushStatus(db: D1Database, userId: string, endpoint: string | null): Promise<PushStatus> {
  const [subs, last] = await db.batch([
    db.prepare(`SELECT endpoint, failure_count, last_success_at FROM push_subscriptions WHERE user_id = ?`).bind(userId),
    db.prepare(`SELECT kind, status, error, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`).bind(userId),
  ]);
  const rows = (subs.results ?? []) as Array<{ endpoint: string; failure_count: number; last_success_at: string | null }>;
  const mine = endpoint ? rows.find((r) => r.endpoint === endpoint) : undefined;
  const n = (last.results?.[0] ?? null) as { kind: string; status: string; error: string | null; created_at: string } | null;
  return {
    devices: rows.length,
    activeDevices: rows.filter((r) => r.failure_count < 5).length,
    thisDevice: endpoint ? (mine ? (mine.failure_count < 5 ? "registered" : "failing") : "missing") : null,
    lastSuccessAt: rows.map((r) => r.last_success_at).filter(Boolean).sort().pop() ?? null,
    lastNotification: n ? { kind: n.kind, status: n.status, error: n.error ? n.error.slice(0, 120) : null, createdAt: n.created_at } : null,
  };
}
