import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { createUserFood, searchFoods } from "@/lib/repo/foods";
import { recentFoods } from "@/lib/repo/meals";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer, req }) => {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 60);
  const db = getDb();
  if (q.length < 2) return json({ results: [], recent: await recentFoods(db, viewer.userId) });
  return json({ results: await searchFoods(db, viewer.userId, q) });
});

const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  caloriesPer100: z.number().min(0).max(950),
  proteinPer100: z.number().min(0).max(100),
  carbsPer100: z.number().min(0).max(100),
  fatPer100: z.number().min(0).max(100),
  servingG: z.number().positive().max(2000).nullable().optional(),
  servingLabel: z.string().max(40).nullable().optional(),
  barcode: z.string().regex(/^\d{8,14}$/).nullable().optional(),
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, createSchema);
  const res = await createUserFood(getDb(), viewer.userId, {
    name: b.name,
    calories_per_100: b.caloriesPer100,
    protein_per_100: b.proteinPer100,
    carbs_per_100: b.carbsPer100,
    fat_per_100: b.fatPer100,
    serving_g: b.servingG ?? null,
    serving_label: b.servingLabel ?? null,
    barcode: b.barcode ?? null,
  });
  if ("error" in res) return fail(res.error, 422);
  return json({ ok: true, food: res }, 201);
});
