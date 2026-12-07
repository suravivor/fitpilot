// Food database access: reference foods, the user's own foods, barcode
// products (Open Food Facts) and the per-user correction memory.
import { newId } from "../ids";
import { isPlausiblePer100, type FoodRef } from "../food/calc";
import { normalize, rankFoods } from "../food/match";

const FOOD_COLS = `id, user_id, name, name_en, aliases, category, calories_per_100, protein_per_100, carbs_per_100,
  fat_per_100, fiber_per_100, serving_g, serving_label, source, verified, barcode, alcohol_per_100, units`;

/** Global + this user's foods. Small table (hundreds of rows) — ranked in memory. */
export async function loadCandidateFoods(db: D1Database, userId: string): Promise<FoodRef[]> {
  const { results } = await db
    // Shared foods (except Open Food Facts rows) + the user's own foods, including products
    // they scanned themselves. OFF data is never part of the shared database (ODbL decision).
    // The Ministry of Health table (thousands of rows) is not loaded here: search reaches it through an indexed
    // pre-filter (searchFoods), so photo/text matching and search stay within the Workers CPU budget.
    .prepare(`SELECT ${FOOD_COLS} FROM food_items WHERE ((user_id IS NULL AND source NOT IN ('OFF', 'MOH')) OR user_id = ?) AND superseded_by IS NULL LIMIT 5000`)
    .bind(userId)
    .all<FoodRef>();
  return results ?? [];
}

/** Ministry of Health foods whose name contains the start of any query word (max 300 rows), for ranking in memory. */
export async function mohCandidates(db: D1Database, query: string): Promise<FoodRef[]> {
  // Prefixes both as typed (final letters, e.g. "לחם") and normalised ("לחמ"), so the index filter never misses a word.
  const raw = query.toLowerCase().replace(/[֑-ׇ׳'`"״”“’]/g, "").split(/[^\p{L}\p{N}%]+/u);
  const words = [...raw, ...normalize(query).split(" ")].filter((w) => w.length >= 2);
  const likes = [...new Set(words.map((w) => `%${w.slice(0, 3).replace(/[%_]/g, "")}%`))].slice(0, 8);
  if (!likes.length) return [];
  try {
    const { results } = await db
      .prepare(`SELECT ${FOOD_COLS} FROM food_items WHERE source = 'MOH' AND user_id IS NULL AND superseded_by IS NULL AND (${likes.map(() => "name LIKE ? OR name_en LIKE ?").join(" OR ")}) LIMIT 300`)
      .bind(...likes.flatMap((l) => [l, l]))
      .all<FoodRef>();
    return results ?? [];
  } catch {
    return [];
  }
}

/**
 * Candidates for photo / text matching: the shared + personal foods, plus the Ministry of Health (Tzameret) rows
 * whose names share a prefix with any detected item — the same indexed pre-filter as search, so a photo with
 * 5 items still reads at most 300 extra rows (CPU budget) and every detected item can match Tzameret.
 */
export async function matchCandidates(db: D1Database, userId: string, names: string[]): Promise<FoodRef[]> {
  const q = names.filter(Boolean).join(" ").slice(0, 400);
  const [foods, moh] = await Promise.all([loadCandidateFoods(db, userId), q ? mohCandidates(db, q) : Promise.resolve([] as FoodRef[])]);
  return [...foods, ...moh];
}

export async function searchFoods(db: D1Database, userId: string, query: string, limit = 15) {
  const [foods, moh] = await Promise.all([loadCandidateFoods(db, userId), mohCandidates(db, query)]);
  return rankFoods(query, [...foods, ...moh], limit).map((s) => ({ ...s.food, score: Math.round(s.score * 100) / 100 }));
}

export async function getFood(db: D1Database, userId: string, id: string): Promise<FoodRef | null> {
  const row = await db
    .prepare(`SELECT ${FOOD_COLS} FROM food_items WHERE id = ? AND (user_id IS NULL OR user_id = ?)`)
    .bind(id, userId)
    .first<FoodRef>();
  return row ?? null;
}

export async function getFoodsByIds(db: D1Database, userId: string, ids: string[]): Promise<Map<string, FoodRef>> {
  const unique = [...new Set(ids)].slice(0, 50);
  const map = new Map<string, FoodRef>();
  if (unique.length === 0) return map;
  const { results } = await db
    .prepare(
      `SELECT ${FOOD_COLS} FROM food_items WHERE (user_id IS NULL OR user_id = ?) AND id IN (${unique.map(() => "?").join(",")})`
    )
    .bind(userId, ...unique)
    .all<FoodRef>();
  for (const f of results ?? []) map.set(f.id, f);
  return map;
}

export async function createUserFood(
  db: D1Database,
  userId: string,
  f: {
    name: string;
    calories_per_100: number;
    protein_per_100: number;
    carbs_per_100: number;
    fat_per_100: number;
    serving_g?: number | null;
    serving_label?: string | null;
    barcode?: string | null;
  }
): Promise<FoodRef | { error: "IMPLAUSIBLE_VALUES" }> {
  if (!isPlausiblePer100(f)) return { error: "IMPLAUSIBLE_VALUES" };
  const id = newId("food");
  await db
    .prepare(
      `INSERT INTO food_items (id, user_id, name, default_unit, calories_per_100, protein_per_100, carbs_per_100, fat_per_100,
         serving_g, serving_label, barcode, source, verified)
       VALUES (?, ?, ?, 'g', ?, ?, ?, ?, ?, ?, ?, 'USER', 0)`
    )
    .bind(
      id,
      userId,
      f.name.trim().slice(0, 120),
      f.calories_per_100,
      f.protein_per_100,
      f.carbs_per_100,
      f.fat_per_100,
      f.serving_g ?? null,
      f.serving_label ?? null,
      f.barcode ?? null
    )
    .run();
  return (await getFood(db, userId, id))!;
}

// ── Barcode → Open Food Facts ────────────────────────────────────────────

interface OffProduct {
  product_name?: string;
  product_name_he?: string;
  brands?: string;
  serving_quantity?: number | string;
  serving_size?: string;
  quantity?: string;
  last_modified_t?: number;
  nutriments?: Record<string, number | string | undefined>;
}

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

export async function lookupBarcode(db: D1Database, userId: string, code: string): Promise<FoodRef | null> {
  const clean = code.replace(/\D/g, "");
  if (clean.length < 8 || clean.length > 14) return null;

  // 1. Already known: the user's own product (incl. their own earlier scan), or a shared non-OFF food.
  const local = await db
    .prepare(`SELECT ${FOOD_COLS} FROM food_items WHERE barcode = ? AND (user_id = ? OR (user_id IS NULL AND source <> 'OFF')) ORDER BY user_id IS NULL LIMIT 1`)
    .bind(clean, userId)
    .first<FoodRef>();
  if (local) return local;

  // 2. Open Food Facts (free, open data — ODbL). Short timeout: the user is waiting.
  let product: OffProduct | null = null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${clean}.json?fields=product_name,product_name_he,brands,nutriments,serving_quantity,serving_size,quantity,last_modified_t`,
      { headers: { "user-agent": "FitPilot/2.0 (fitpilot.pages.dev)" }, signal: ctrl.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { status?: number; product?: OffProduct };
      if (data.status === 1 && data.product) product = data.product;
    }
  } catch {
    return null;
  }
  if (!product?.nutriments) return null;

  const n = product.nutriments;
  const kcal = num(n["energy-kcal_100g"]) ?? (num(n["energy_100g"]) != null ? Math.round(num(n["energy_100g"])! / 4.184) : null);
  const p = num(n["proteins_100g"]);
  const c = num(n["carbohydrates_100g"]);
  const fat = num(n["fat_100g"]);
  if (kcal == null || p == null || c == null || fat == null) return null;
  const row = { calories_per_100: kcal, protein_per_100: p, carbs_per_100: c, fat_per_100: fat };
  if (!isPlausiblePer100(row)) return null;

  const name = (product.product_name_he || product.product_name || "").trim();
  if (!name) return null;
  const brand = product.brands?.split(",")[0]?.trim();
  const id = newId("off");
  const servingG = num(product.serving_quantity);
  await db
    .prepare(
      `INSERT INTO food_items (id, user_id, name, name_en, default_unit, calories_per_100, protein_per_100, carbs_per_100, fat_per_100,
         fiber_per_100, serving_g, serving_label, barcode, source, verified, category, brand, package_size, source_updated_at)
       VALUES (?, ?, ?, ?, 'g', ?, ?, ?, ?, ?, ?, ?, ?, 'OFF', 0, 'packaged', ?, ?, ?)`
    )
    .bind(
      id,
      userId, // cached for this user only, never in the shared database
      brand ? `${name} (${brand})`.slice(0, 120) : name.slice(0, 120),
      product.product_name ?? null,
      kcal,
      p,
      c,
      fat,
      num(n["fiber_100g"]),
      servingG && servingG > 0 && servingG < 2000 ? servingG : null,
      product.serving_size?.slice(0, 40) ?? null,
      clean,
      brand?.slice(0, 80) ?? null,
      product.quantity?.trim().slice(0, 40) || null,
      product.last_modified_t && product.last_modified_t > 0 ? new Date(product.last_modified_t * 1000).toISOString().slice(0, 10) : null
    )
    .run();
  return getFood(db, userId, id);
}

/** Label facts for a branded product: brand, pack size and when the source last updated it (null when unknown). */
export async function productInfo(db: D1Database, userId: string, id: string): Promise<{ brand: string | null; packageSize: string | null; updatedAt: string | null; source: string | null }> {
  try {
    const r = await db
      .prepare(`SELECT brand, package_size, source_updated_at, source FROM food_items WHERE id = ? AND (user_id IS NULL OR user_id = ?)`)
      .bind(id, userId)
      .first<{ brand: string | null; package_size: string | null; source_updated_at: string | null; source: string | null }>();
    return { brand: r?.brand ?? null, packageSize: r?.package_size ?? null, updatedAt: r?.source_updated_at?.slice(0, 10) ?? null, source: r?.source ?? null };
  } catch {
    return { brand: null, packageSize: null, updatedAt: null, source: null };
  }
}

// ── Correction memory ────────────────────────────────────────────────────

export interface Correction {
  detected_key: string;
  food_item_id: string | null;
  food_name: string;
  typical_grams: number | null;
  times: number;
}

export async function getCorrections(db: D1Database, userId: string, detectedNames: string[]): Promise<Map<string, Correction>> {
  const keys = [...new Set(detectedNames.map(normalize).filter(Boolean))].slice(0, 40);
  const map = new Map<string, Correction>();
  if (!keys.length) return map;
  const { results } = await db
    .prepare(
      `SELECT detected_key, food_item_id, food_name, typical_grams, times FROM food_corrections
        WHERE user_id = ? AND detected_key IN (${keys.map(() => "?").join(",")})`
    )
    .bind(userId, ...keys)
    .all<Correction>();
  for (const c of results ?? []) map.set(c.detected_key, c);
  return map;
}

/**
 * Remember what the user confirmed for a detected label: which food and a
 * running average of the grams. Only the user's own mapping is stored —
 * reference nutrition values are never modified.
 */
export async function recordCorrection(
  db: D1Database,
  userId: string,
  detectedName: string,
  foodItemId: string | null,
  foodName: string,
  grams: number
) {
  const key = normalize(detectedName);
  if (!key || !(grams > 0)) return;
  await db
    .prepare(
      `INSERT INTO food_corrections (id, user_id, detected_key, food_item_id, food_name, typical_grams, times)
       VALUES (?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(user_id, detected_key) DO UPDATE SET
         food_item_id = excluded.food_item_id,
         food_name = excluded.food_name,
         typical_grams = ROUND((COALESCE(food_corrections.typical_grams, excluded.typical_grams) * MIN(food_corrections.times, 4) + excluded.typical_grams) / (MIN(food_corrections.times, 4) + 1)),
         times = food_corrections.times + 1,
         updated_at = datetime('now')`
    )
    .bind(newId("fc"), userId, key, foodItemId, foodName.slice(0, 120), Math.round(grams))
    .run();
}

// ── Recipes (0013) ─────────────────────────────────────────────────────────────────────────────────
export interface RecipeView {
  id: string;
  source: string;
  name: string | null;
  totalG: number | null;
  ingredients: Array<{ name: string; foodId: string | null; grams: number | null; share: number | null }>;
}

/** The composition of a dish (a shared food), or null. Ingredient names come from FitPilot's foods when known. */
export async function recipeForFood(db: D1Database, foodId: string): Promise<RecipeView | null> {
  try {
    const r = await db.prepare(`SELECT id, source, name, total_g FROM food_recipes WHERE food_item_id = ? LIMIT 1`).bind(foodId).first<{ id: string; source: string; name: string | null; total_g: number | null }>();
    if (!r) return null;
    const { results } = await db
      .prepare(
        `SELECT COALESCE(f.name, i.name, i.source_ingredient_ref) AS name, i.ingredient_food_id AS foodId, i.grams, i.share
           FROM food_recipe_ingredients i LEFT JOIN food_items f ON f.id = i.ingredient_food_id
          WHERE i.recipe_id = ? ORDER BY COALESCE(i.grams, i.share * 1000) DESC, i.position`
      )
      .bind(r.id)
      .all<{ name: string; foodId: string | null; grams: number | null; share: number | null }>();
    return { id: r.id, source: r.source, name: r.name, totalG: r.total_g, ingredients: results ?? [] };
  } catch {
    return null; // before migration 0013
  }
}
