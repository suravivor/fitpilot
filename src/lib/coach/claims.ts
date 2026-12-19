// Atomic delivery claims (0016). Before ANY channel sends a coach event to the user, it must win the
// (user_id, event_id) row with ONE upsert statement — atomic in D1/SQLite, so two workers, two overlapping
// assistant pulls, a retry, or push racing the assistant can never both win.
//
//   won          → this caller may send; afterwards markDelivered (or release on failure)
//   lost         → another caller holds it or it was already delivered: do not send
//   unavailable  → the table is missing (a database without 0016): callers fall back to the previous
//                  behaviour, so this build stays compatible with hybrid-202612072216 databases.
export type ClaimResult = "won" | "lost" | "unavailable";
export type Channel = "push" | "assistant";

export const ASSISTANT_LEASE_MIN = 15;
const FOREVER = "9999-12-31T23:59:59.000Z";

/**
 * Claim one event. The upsert takes the row only when it is free: no row yet, or an assistant lease that
 * expired without a report, or the SAME claim id (an idempotent retry of the same pull). A delivered row,
 * a push in progress, or another live assistant lease is never taken.
 */
export async function claimEvent(
  db: D1Database,
  userId: string,
  eventId: string,
  channel: Channel,
  claimId: string,
  now: Date,
  leaseMin = ASSISTANT_LEASE_MIN
): Promise<ClaimResult> {
  const at = now.toISOString();
  const lease = channel === "push" ? FOREVER : new Date(now.getTime() + leaseMin * 60_000).toISOString();
  try {
    await db
      .prepare(
        `INSERT INTO delivery_claims (user_id, event_id, channel, claim_id, status, claimed_at, lease_until)
         VALUES (?, ?, ?, ?, 'claimed', ?, ?)
         ON CONFLICT(user_id, event_id) DO UPDATE SET
           channel = excluded.channel, claim_id = excluded.claim_id, claimed_at = excluded.claimed_at, lease_until = excluded.lease_until
         WHERE delivery_claims.status = 'claimed'
           AND (delivery_claims.claim_id = excluded.claim_id
                OR (delivery_claims.channel = 'assistant' AND delivery_claims.lease_until <= excluded.claimed_at))`
      )
      .bind(userId, eventId, channel, claimId, at, lease)
      .run();
    const row = await db.prepare(`SELECT claim_id, status FROM delivery_claims WHERE user_id = ? AND event_id = ?`).bind(userId, eventId).first<{ claim_id: string; status: string }>();
    return row && row.claim_id === claimId && row.status === "claimed" ? "won" : "lost";
  } catch (e) {
    if (/no such table/i.test(String((e as Error)?.message ?? e))) return "unavailable";
    throw e;
  }
}

/** Gives a claim back (send failed / nothing to send to), so another channel or a later pull may deliver it. */
export async function releaseClaim(db: D1Database, userId: string, eventId: string, claimId: string) {
  try {
    await db.prepare(`DELETE FROM delivery_claims WHERE user_id = ? AND event_id = ? AND claim_id = ? AND status = 'claimed'`).bind(userId, eventId, claimId).run();
  } catch {}
}

/** Marks an event delivered (idempotent). Works with or without a prior claim (assistants that report without pulling). */
export async function markDelivered(db: D1Database, userId: string, eventId: string, channel: Channel, now: Date) {
  const at = now.toISOString();
  try {
    await db
      .prepare(
        `INSERT INTO delivery_claims (user_id, event_id, channel, claim_id, status, claimed_at, lease_until, delivered_at)
         VALUES (?, ?, ?, 'report', 'delivered', ?, ?, ?)
         ON CONFLICT(user_id, event_id) DO UPDATE SET status = 'delivered', delivered_at = COALESCE(delivery_claims.delivered_at, excluded.delivered_at)`
      )
      .bind(userId, eventId, channel, at, FOREVER, at)
      .run();
  } catch {}
}

/** Claim state for a set of events: which are delivered / held by push / held by a live assistant lease. */
export async function claimStates(db: D1Database, userId: string, eventIds: string[], now: Date) {
  const out = new Map<string, { channel: Channel; status: string; claimId: string; live: boolean }>();
  if (!eventIds.length) return out;
  try {
    const { results } = await db
      .prepare(`SELECT event_id, channel, status, claim_id, lease_until FROM delivery_claims WHERE user_id = ? AND event_id IN (${eventIds.map(() => "?").join(",")})`)
      .bind(userId, ...eventIds)
      .all<{ event_id: string; channel: Channel; status: string; claim_id: string; lease_until: string }>();
    for (const r of results ?? []) out.set(r.event_id, { channel: r.channel, status: r.status, claimId: r.claim_id, live: r.lease_until > now.toISOString() });
  } catch {}
  return out;
}
