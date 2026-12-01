import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { addBodyMeasurement, listBodyMeasurements } from "@/lib/db";
import { isValidDateStr, todayLocal } from "@/lib/time";

export const runtime = "edge";

const schema = z.object({
  type: z.enum(["waist", "chest", "arm", "thigh", "hip", "neck"]),
  valueCm: z.number().positive().max(300),
  measuredAt: z.string().optional(),
});

export const GET = withViewer(async ({ viewer }) => json({ measurements: await listBodyMeasurements(getDb(), viewer.userId, 200) }));

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const measuredAt = b.measuredAt && isValidDateStr(b.measuredAt) ? b.measuredAt : todayLocal(viewer.tz);
  const entry = await addBodyMeasurement(getDb(), viewer.userId, b.type, b.valueCm, measuredAt);
  return json({ ok: true, entry }, 201);
});
