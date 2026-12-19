import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { listSavedMeals, saveMealTemplate, type NewMealItem } from "@/lib/db";
import { getMeal } from "@/lib/repo/meals";

export const runtime = "edge";

const itemSchema = z.object({
  food_item_id: z.string().nullable().optional(),
  food_name: z.string().min(1),
  quantity: z.number().positive(),
  unit: z.string().default("g"),
  calories_kcal: z.number().min(0),
  protein_g: z.number().min(0),
  carbs_g: z.number().min(0),
  fat_g: z.number().min(0),
});

const schema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["favorite", "repeated", "custom", "recipe"]).default("favorite"),
  // Recipe: how many servings the ingredients make (values per serving = total / servings).
  servings: z.number().positive().max(50).optional(),
  fromMealId: z.string().optional(),
  items: z.array(itemSchema).min(1).max(30).optional(),
});

export const GET = withViewer(async ({ viewer }) => {
  const savedMeals = await listSavedMeals(getDb(), viewer.userId);
  return json({
    savedMeals: savedMeals.map((m) => {
      let items: NewMealItem[] = [];
      try {
        items = JSON.parse(m.items_json);
      } catch {}
      const totals = items.reduce(
        (a, i) => ({ calories: a.calories + i.calories_kcal, protein: a.protein + i.protein_g }),
        { calories: 0, protein: 0 }
      );
      const servings = (m as { servings?: number | null }).servings ?? null;
      const per = m.kind === "recipe" && servings ? servings : 1;
      return {
        id: m.id,
        name: m.name,
        kind: m.kind,
        use_count: m.use_count,
        items,
        servings,
        calories: Math.round(totals.calories),
        protein: Math.round(totals.protein),
        perServing: m.kind === "recipe" ? { calories: Math.round(totals.calories / per), protein: Math.round(totals.protein / per) } : null,
      };
    }),
  });
});

export const POST = withViewer(async ({ viewer, req }) => {
  const body = await readJson(req, schema);
  const db = getDb();
  let items: NewMealItem[] | undefined = body.items as NewMealItem[] | undefined;
  if (body.fromMealId) {
    const meal = await getMeal(db, viewer.userId, body.fromMealId);
    if (!meal) return fail("NOT_FOUND", 404);
    items = meal.items.map((i) => ({
      food_item_id: i.food_item_id,
      food_name: i.food_name,
      quantity: i.quantity,
      unit: i.unit,
      calories_kcal: i.calories_kcal,
      protein_g: i.protein_g,
      carbs_g: i.carbs_g,
      fat_g: i.fat_g,
    }));
  }
  if (!items?.length) return fail("INVALID_INPUT", 400);
  if (body.kind === "recipe" && !body.servings) return fail("SERVINGS_REQUIRED", 400);
  const saved = await saveMealTemplate(db, viewer.userId, body.name, body.kind, items, body.kind === "recipe" ? body.servings! : null);
  return json({ ok: true, saved }, 201);
});
