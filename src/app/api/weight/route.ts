import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { addWeightEntry, computeWeightTrend, getActiveGoal, listWeightEntries } from "@/lib/db";
import { dailyWeights, trendSeries } from "@/lib/coach/weight";
import { addMessage } from "@/lib/repo/coach";
import { isValidDateStr, todayLocal } from "@/lib/time";

export const runtime = "edge";

const schema = z.object({
  valueKg: z.number().min(25).max(400),
  measuredAt: z.string().optional(), // local 'YYYY-MM-DD', defaults to today
  note: z.string().max(200).optional(),
});

export const GET = withViewer(async ({ viewer }) => {
  const entries = await listWeightEntries(getDb(), viewer.userId, 120);
  return json({ entries, trend: computeWeightTrend(entries), series: trendSeries(dailyWeights(entries)) });
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const today = todayLocal(viewer.tz);
  const measuredAt = b.measuredAt && isValidDateStr(b.measuredAt) ? b.measuredAt : today;
  if (measuredAt > today) return fail("FUTURE_DATE", 400);
  const db = getDb();
  const entry = await addWeightEntry(db, viewer.userId, b.valueKg, measuredAt, { source: "REPORTED", confidence: "HIGH", note: b.note });

  // Milestone on the TREND (never on one reading): a new lowest trend for a weight-loss goal.
  const [entries, goal] = await Promise.all([listWeightEntries(db, viewer.userId, 120), getActiveGoal(db, viewer.userId)]);
  const series = trendSeries(dailyWeights(entries));
  if (goal && (goal.goal_type === "weight_loss" || goal.goal_type === "recomposition") && series.length >= 8) {
    const last = series[series.length - 1];
    const prevMin = Math.min(...series.slice(0, -1).map((p) => p.trend));
    const start = series[0].trend;
    if (last.trend < prevMin - 0.05 && start - last.trend >= 1) {
      const lost = Math.round((start - last.trend) * 10) / 10;
      await addMessage(db, viewer.userId, {
        role: "coach",
        kind: "milestone",
        dedupeKey: `trendlow:${Math.floor(lost)}`,
        body:
          viewer.locale === "he"
            ? `אבן דרך: המגמה ירדה ב-${lost} ק"ג מאז שהתחלנו למדוד. זה לא מספר משקילה אחת — זו התקדמות אמיתית.`
            : `Milestone: your trend is down ${lost} kg since we started. That's not one weigh-in — it's real progress.`,
        data: { lost },
      });
    }
  }
  return json({ ok: true, entry, trend: computeWeightTrend(entries), series }, 201);
});
