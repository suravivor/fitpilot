import { getDb } from "@/lib/cf";
import { json, withViewer } from "@/lib/api";
import { buildSnapshot } from "@/lib/coach/snapshot";
import { analyzeWeek } from "@/lib/coach/adaptive";
import { getPhase } from "@/lib/coach/phases";
import { recentTargetChanges } from "@/lib/coach/target-changes";

export const runtime = "edge";

/** Everything behind the user's target, in one read: phase, expenditure range, pace, bounds, and every past change with its reason. */
export const GET = withViewer(async ({ viewer }) => {
  const db = getDb();
  const s = await buildSnapshot(db, { userId: viewer.userId, locale: viewer.locale, tz: viewer.tz, name: viewer.displayName, profile: viewer.profile });
  const phase = await getPhase(db, viewer.userId, s.today, s.goal?.goal_type);
  const a = analyzeWeek(s, phase);
  return json({
    phase,
    current: a.current,
    expenditure: a.expenditure,
    expenditureRange: a.expenditureRange,
    targetRateKgPerWeek: a.targetRateKgPerWeek,
    rateKgPerWeek: a.rateKgPerWeek,
    pace: a.pace,
    quality: a.quality,
    qualityNotes: a.qualityNotes,
    bounds: a.bounds,
    nextStep: { proposal: a.proposal, reason: a.reason, expected: a.expected },
    changes: await recentTargetChanges(db, viewer.userId, 12),
  });
});
