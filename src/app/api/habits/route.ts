import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { getHabits, upsertHabits } from "@/lib/repo/coach";
import { addDays, isValidDateStr, todayLocal } from "@/lib/time";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer, req }) => {
  const today = todayLocal(viewer.tz);
  const days = Math.min(60, Math.max(1, Number(new URL(req.url).searchParams.get("days") ?? 7)));
  return json({ habits: await getHabits(getDb(), viewer.userId, addDays(today, -(days - 1)), today) });
});

const schema = z.object({
  date: z.string().optional(),
  addWaterMl: z.number().int().min(-2000).max(2000).optional(),
  waterMl: z.number().int().min(0).max(10000).nullable().optional(),
  sleepHours: z.number().min(0).max(16).nullable().optional(),
  energy: z.number().int().min(1).max(5).nullable().optional(),
  hunger: z.number().int().min(1).max(5).nullable().optional(),
  mood: z.number().int().min(1).max(5).nullable().optional(),
  soreness: z.number().int().min(1).max(5).nullable().optional(),
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const day = b.date && isValidDateStr(b.date) ? b.date : todayLocal(viewer.tz);
  const habit = await upsertHabits(getDb(), viewer.userId, day, {
    addWaterMl: b.addWaterMl,
    water_ml: b.waterMl,
    sleep_hours: b.sleepHours,
    energy: b.energy,
    hunger: b.hunger,
    mood: b.mood,
    soreness: b.soreness,
  });
  return json({ ok: true, habit });
});
