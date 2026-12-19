import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { buildSnapshot } from "@/lib/coach/snapshot";
import { loadLifeCoach } from "@/lib/coach/engine";
import { BASELINE_HOURS } from "@/lib/coach/lifecoach";
import { updateSettings } from "@/lib/db";

export const runtime = "edge";

// The user's answer to a measurement prompt. Nothing here touches measurements or targets:
//   later → no prompt/push for 12 hours.
//   skip  → opening sequence: no more opening reminders. Weekly: this one event is skipped
//           ("not this week"); the chosen day and the following weeks are unchanged.
const schema = z.object({ action: z.enum(["later", "skip"]) }).strict();

export const POST = withViewer(async ({ viewer, req }) => {
  const { action } = await readJson(req, schema);
  const db = getDb();
  const s = await buildSnapshot(db, { userId: viewer.userId, locale: viewer.locale, tz: viewer.tz, name: viewer.displayName, profile: viewer.profile });
  const lc = await loadLifeCoach(db, s);
  if (!lc) return fail("NOT_AVAILABLE", 503);
  const now = Date.now();
  try {
    if (action === "later") {
      await updateSettings(db, viewer.userId, { measure_snooze_until: new Date(now + 12 * 3_600_000).toISOString() });
    } else if (lc.baseline.active) {
      // Until the end of the 48h window — after that the opening sequence is over anyway.
      const signup = await db.prepare(`SELECT created_at FROM users WHERE id = ?`).bind(viewer.userId).first<{ created_at: string }>();
      const end = signup ? new Date(`${signup.created_at.replace(" ", "T")}Z`).getTime() + BASELINE_HOURS * 3_600_000 : now + BASELINE_HOURS * 3_600_000;
      await updateSettings(db, viewer.userId, { measure_snooze_until: new Date(Math.max(end, now)).toISOString() });
    } else {
      await updateSettings(db, viewer.userId, { checkin_skipped_cycle: lc.weekly.eventDate });
    }
  } catch {
    // Columns from migration 0011 not present yet.
    return fail("NOT_AVAILABLE", 503);
  }
  return json({ ok: true });
});
