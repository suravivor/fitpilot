import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { getActiveNutritionTarget, setNutritionTarget, writeAudit } from "@/lib/db";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer }) => json({ target: await getActiveNutritionTarget(getDb(), viewer.userId) }));

const schema = z.object({
  calories: z.number().int().min(1000).max(6000),
  protein: z.number().int().min(20).max(400),
  carbs: z.number().int().min(0).max(900),
  fat: z.number().int().min(20).max(300),
});

/** The user edits their own targets (always allowed; history is kept). */
export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const fromMacros = b.protein * 4 + b.carbs * 4 + b.fat * 9;
  if (Math.abs(fromMacros - b.calories) > Math.max(150, b.calories * 0.12)) return fail("MACROS_DONT_MATCH_CALORIES", 422, { fromMacros });
  const db = getDb();
  const target = await setNutritionTarget(db, viewer.userId, {
    calories_kcal: b.calories,
    protein_g: b.protein,
    carbs_g: b.carbs,
    fat_g: b.fat,
    source: "REPORTED",
    confidence: "HIGH",
    approved: true,
    change: { kind: "user_edit", reason: viewer.locale === "he" ? "עדכנת את היעד בעצמך." : "You edited the target yourself." },
  });
  await writeAudit(db, viewer.userId, "targets_edited_by_user", "nutrition_target", target.id, null, JSON.stringify(b), "user");
  return json({ ok: true, target });
});
