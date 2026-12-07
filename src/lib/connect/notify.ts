// Push for a new proposal, through the existing push sender. The lock-screen
// text is deliberately generic: no foods, calories, weights or workout content.
import { getOrCreateSettings } from "@/lib/db";
import { listPushSubs, markPushResult } from "@/lib/repo/coach";
import { vapidKeys } from "@/lib/coach/engine";
import { sendPush } from "@/lib/push/webpush";
import { hmToMinutes, inWindow, localMinutes } from "@/lib/time";

export function proposalPushPayload(proposalId: string) {
  return { title: "FitPilot", body: "יש לך הצעת רישום חדשה ב-FitPilot", url: `/connect/approvals/${encodeURIComponent(proposalId)}`, tag: "fitpilot-proposal" };
}

const THROTTLE_MINUTES = 10;

/** Returns the push status stored on the proposal: sent | failed | skipped:<reason>. */
export async function notifyProposal(db: D1Database, userId: string, tz: string, proposalId: string, now = new Date()): Promise<string> {
  const status = await decide(db, userId, tz, proposalId, now);
  await db.prepare(`UPDATE assistant_proposals SET push_status = ? WHERE id = ?`).bind(status, proposalId).run();
  return status;
}

async function decide(db: D1Database, userId: string, tz: string, proposalId: string, now: Date): Promise<string> {
  const settings = await getOrCreateSettings(db, userId);
  if (settings.notifications_enabled !== 1) return "skipped:notifications_off";
  const quiet = inWindow(localMinutes(now, tz), hmToMinutes(settings.quiet_hours_start, 22 * 60), hmToMinutes(settings.quiet_hours_end, 7 * 60));
  if (quiet) return "skipped:quiet_hours";
  const recent = await db
    .prepare(`SELECT COUNT(*) AS n FROM assistant_proposals WHERE user_id = ? AND push_status = 'sent' AND created_at > ?`)
    .bind(userId, new Date(now.getTime() - THROTTLE_MINUTES * 60_000).toISOString())
    .first<{ n: number }>();
  if (Number(recent?.n ?? 0) > 0) return "skipped:recently_notified";
  const keys = vapidKeys();
  if (!keys) return "skipped:push_not_configured";
  const subs = await listPushSubs(db, userId);
  if (!subs.length) return "skipped:no_subscription";
  let ok = false;
  for (const s of subs) {
    const r = await sendPush(s, proposalPushPayload(proposalId), keys);
    await markPushResult(db, s.id, r.ok, r.gone);
    ok ||= r.ok;
  }
  return ok ? "sent" : "failed";
}
