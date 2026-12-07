// GET /api/foods/{id}/recipe — what a dish is made of (Ministry of Health recipes). Shared foods only.
import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { getFood, recipeForFood } from "@/lib/repo/foods";

export const runtime = "edge";

export const GET = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const db = getDb();
  const food = await getFood(db, viewer.userId, params.id);
  if (!food) return fail("NOT_FOUND", 404);
  const recipe = await recipeForFood(db, food.id);
  return recipe ? json({ recipe }) : fail("NOT_FOUND", 404);
});
