import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { listPushSubs, markPushResult, reserveNotification, setNotificationStatus } from "@/lib/repo/coach";
import { vapidKeys } from "@/lib/coach/engine";
import { sendPush } from "@/lib/push/webpush";

export const runtime = "edge";

/** Sends a test notification to every device of the current user. */
export const POST = withViewer(async ({ viewer }) => {
  const keys = vapidKeys();
  if (!keys) return fail("PUSH_NOT_CONFIGURED", 503);
  const db = getDb();
  const subs = await listPushSubs(db, viewer.userId);
  if (!subs.length) return fail("NO_SUBSCRIPTION", 404);
  const he = viewer.locale === "he";
  const msg = { title: he ? "ההתראות פועלות" : "Notifications are on", body: he ? "מעכשיו אעדכן אותך רק כשיש משהו שחשוב לדעת." : "From now on I'll only notify you when it matters.", url: "/coach" };
  const id = await reserveNotification(db, viewer.userId, { kind: "test", ...msg, dedupeKey: `test:${Date.now()}` });
  let sent = 0;
  const errors: string[] = [];
  for (const s of subs) {
    const r = await sendPush(s, { ...msg, nid: id ?? undefined }, keys); // a tap on the test is recorded as "opened"
    await markPushResult(db, s.id, r.ok, r.gone);
    if (r.ok) sent++;
    else errors.push(r.error ?? `HTTP ${r.status}`);
  }
  if (id) await setNotificationStatus(db, id, sent ? "SENT" : "FAILED", sent ? null : errors[0]);
  return json({ ok: sent > 0, sent, devices: subs.length, errors });
});
