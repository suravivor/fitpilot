import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { isSameOrigin } from "@/lib/connect/origin";
import { activeHold, clearUrgentHold, RESPONSE } from "@/lib/coach/safety";

export const runtime = "edge";

/** The active safety hold, if any (for the banner). */
export const GET = withViewer(async ({ viewer }) => {
  const h = await activeHold(getDb(), viewer.userId);
  return json({ hold: h ? { level: h.level, responses: h.reasons.map((r) => ({ reason: r, text: RESPONSE[r].he, call: RESPONSE[r].who ?? null })) } : null });
});

/** "I'm OK now": clears an urgent hold; the coach resumes. Only the user, from the app. */
export const DELETE = withViewer(async ({ viewer, req }) => {
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  return json({ ok: true, cleared: await clearUrgentHold(getDb(), viewer.userId) });
});
