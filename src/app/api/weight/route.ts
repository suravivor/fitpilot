import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { computeWeightTrend, listWeightEntries } from "@/lib/db";
import { FutureDateError, logWeight, weightLogSchema } from "@/lib/logging";
import { dailyWeights, trendSeries } from "@/lib/coach/weight";

export const runtime = "edge";

const schema = weightLogSchema;

export const GET = withViewer(async ({ viewer }) => {
  const entries = await listWeightEntries(getDb(), viewer.userId, 120);
  return json({ entries, trend: computeWeightTrend(entries), series: trendSeries(dailyWeights(entries)) });
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  try {
    const { entry, entries, series } = await logWeight(getDb(), viewer, b);
    return json({ ok: true, entry, trend: computeWeightTrend(entries), series }, 201);
  } catch (e) {
    if (e instanceof FutureDateError) return fail("FUTURE_DATE", 400);
    throw e;
  }
});
