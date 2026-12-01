import { getDb } from "@/lib/cf";
import { json, withViewer } from "@/lib/api";
import { buildSnapshot } from "@/lib/coach/snapshot";
import { buildExtras, deliverDue } from "@/lib/coach/engine";
import { dailyPlan } from "@/lib/coach/rules";
import { unreadCount } from "@/lib/repo/coach";

export const runtime = "edge";

/** Today's plan (greeting, tasks, focus) — also drops due coach messages into the inbox. */
export const GET = withViewer(async ({ viewer }) => {
  const db = getDb();
  const s = await buildSnapshot(db, { userId: viewer.userId, locale: viewer.locale, tz: viewer.tz, name: viewer.displayName, profile: viewer.profile });
  const x = await buildExtras(db, s);
  await deliverDue(db, s, x, { push: false });
  const plan = dailyPlan(s, x);
  return json({ ...plan, unread: await unreadCount(db, viewer.userId), totals: s.todayTotals, target: s.target });
});
