// Meals & diary data access (FitPilot 2.0).
//
//  - Every meal carries `local_date` (the user's calendar day), so "today"
//    follows the user's timezone, not UTC.
//  - Writes accept a client-generated `clientRequestId`; a retried or
//    double-tapped save returns the already-saved meal instead of logging
//    it twice (unique index on (user_id, client_request_id)).
//  - All lookups are scoped by user_id — an id from another account is
//    simply "not found".
import { newId } from "../ids";
import { localDate } from "../time";

export type FoodSource = "DB" | "USER_FOOD" | "OFF" | "MANUAL" | "AI_ESTIMATE";
export type MealSlot = "breakfast" | "lunch" | "dinner" | "snack";

export interface DiaryItem {
  id: string;
  meal_id: string;
  food_item_id: string | null;
  food_name: string;
  quantity: number;
  unit: string;
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  is_estimated: number;
  preparation: "raw" | "cooked" | null;
  food_source: FoodSource | null;
  quantity_low: number | null;
  quantity_high: number | null;
  detected_name: string | null;
  unit_label?: string | null;
  unit_count?: number | null;
  alcohol_g?: number | null;
}

export interface DiaryMeal {
  id: string;
  user_id: string;
  logged_at: string;
  local_date: string;
  meal_slot: MealSlot | null;
  source: string;
  name: string | null;
  photo_id: string | null;
  items: DiaryItem[];
}

export interface NewItem {
  food_item_id?: string | null;
  food_name: string;
  quantity: number;
  unit?: string;
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  confidence?: "HIGH" | "MEDIUM" | "LOW";
  is_estimated?: boolean;
  preparation?: "raw" | "cooked" | null;
  food_source?: FoodSource | null;
  quantity_low?: number | null;
  quantity_high?: number | null;
  detected_name?: string | null;
  unit_label?: string | null;
  unit_count?: number | null;
  alcohol_g?: number | null;
}

export interface Totals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

function itemStmt(db: D1Database, mealId: string, item: NewItem) {
  return db
    .prepare(
      `INSERT INTO meal_items
        (id, meal_id, food_item_id, food_name, quantity, unit, calories_kcal, protein_g, carbs_g, fat_g,
         confidence, is_estimated, preparation, food_source, quantity_low, quantity_high, detected_name,
         unit_label, unit_count, alcohol_g)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId("mi"),
      mealId,
      item.food_item_id ?? null,
      item.food_name.slice(0, 120),
      r1(item.quantity),
      item.unit ?? "g",
      r1(item.calories_kcal),
      r1(item.protein_g),
      r1(item.carbs_g),
      r1(item.fat_g),
      item.confidence ?? "HIGH",
      item.is_estimated ? 1 : 0,
      item.preparation ?? null,
      item.food_source ?? null,
      item.quantity_low ?? null,
      item.quantity_high ?? null,
      item.detected_name ?? null,
      item.unit_label ? item.unit_label.slice(0, 24) : null,
      item.unit_label && item.unit_count ? r1(item.unit_count) : null,
      item.alcohol_g != null ? r1(item.alcohol_g) : null
    );
}

export function defaultSlotFor(minutes: number): MealSlot {
  if (minutes >= 4 * 60 && minutes < 11 * 60) return "breakfast";
  if (minutes >= 11 * 60 && minutes < 16 * 60) return "lunch";
  if (minutes >= 17 * 60 + 30 && minutes < 22 * 60 + 30) return "dinner";
  return "snack";
}

export async function getMealByClientRequest(db: D1Database, userId: string, clientRequestId: string) {
  const row = await db
    .prepare(`SELECT id FROM meals WHERE user_id = ? AND client_request_id = ?`)
    .bind(userId, clientRequestId)
    .first<{ id: string }>();
  return row ? getMeal(db, userId, row.id) : null;
}

export async function createMeal(
  db: D1Database,
  userId: string,
  tz: string,
  input: {
    loggedAt?: string;
    localDate?: string;
    slot: MealSlot | null;
    source: "MANUAL" | "PHOTO_AI" | "TEMPLATE" | "COPY" | "BARCODE" | "TEXT_AI";
    name?: string | null;
    photoId?: string | null;
    clientRequestId?: string | null;
    items: NewItem[];
  }
): Promise<{ meal: DiaryMeal; duplicate: boolean }> {
  if (input.clientRequestId) {
    const existing = await getMealByClientRequest(db, userId, input.clientRequestId);
    if (existing) return { meal: existing, duplicate: true };
  }
  const loggedAt = input.loggedAt ?? new Date().toISOString();
  const day = input.localDate ?? localDate(new Date(loggedAt), tz);
  const mealId = newId("meal");
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO meals (id, user_id, logged_at, meal_slot, source, local_date, name, photo_id, client_request_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          mealId,
          userId,
          loggedAt,
          input.slot,
          input.source,
          day,
          input.name ?? null,
          input.photoId ?? null,
          input.clientRequestId ?? null
        ),
      ...input.items.map((it) => itemStmt(db, mealId, it)),
    ]);
  } catch (e) {
    // Two concurrent requests with the same clientRequestId: the unique
    // index rejects the second insert (the batch is atomic, so no orphan
    // items) — return the winner instead of an error.
    if (input.clientRequestId) {
      const existing = await getMealByClientRequest(db, userId, input.clientRequestId);
      if (existing) return { meal: existing, duplicate: true };
    }
    throw e;
  }
  const meal = await getMeal(db, userId, mealId);
  if (!meal) throw new Error("MEAL_CREATE_FAILED");
  return { meal, duplicate: false };
}

export async function getMeal(db: D1Database, userId: string, mealId: string): Promise<DiaryMeal | null> {
  const meal = await db
    .prepare(`SELECT * FROM meals WHERE id = ? AND user_id = ?`)
    .bind(mealId, userId)
    .first<Omit<DiaryMeal, "items">>();
  if (!meal) return null;
  const { results } = await db
    .prepare(`SELECT * FROM meal_items WHERE meal_id = ? ORDER BY created_at ASC, rowid ASC`)
    .bind(mealId)
    .all<DiaryItem>();
  return { ...meal, items: results ?? [] };
}

/** All meals of one local day, with items, in two queries. */
export async function getDiary(db: D1Database, userId: string, day: string): Promise<DiaryMeal[]> {
  const { results: meals } = await db
    .prepare(`SELECT * FROM meals WHERE user_id = ? AND local_date = ? ORDER BY logged_at ASC`)
    .bind(userId, day)
    .all<Omit<DiaryMeal, "items">>();
  if (!meals || meals.length === 0) return [];
  const { results: items } = await db
    .prepare(
      `SELECT mi.* FROM meal_items mi JOIN meals m ON m.id = mi.meal_id
        WHERE m.user_id = ? AND m.local_date = ? ORDER BY mi.created_at ASC, mi.rowid ASC`
    )
    .bind(userId, day)
    .all<DiaryItem>();
  const byMeal = new Map<string, DiaryItem[]>();
  for (const it of items ?? []) {
    const list = byMeal.get(it.meal_id) ?? [];
    list.push(it);
    byMeal.set(it.meal_id, list);
  }
  return meals.map((m) => ({ ...m, items: byMeal.get(m.id) ?? [] }));
}

export function totalsOf(meals: Array<{ items: Array<Pick<DiaryItem, "calories_kcal" | "protein_g" | "carbs_g" | "fat_g">> }>): Totals {
  let calories = 0,
    protein = 0,
    carbs = 0,
    fat = 0;
  for (const m of meals)
    for (const i of m.items) {
      calories += i.calories_kcal;
      protein += i.protein_g;
      carbs += i.carbs_g;
      fat += i.fat_g;
    }
  return { calories: Math.round(calories), protein: Math.round(protein), carbs: Math.round(carbs), fat: Math.round(fat) };
}

export interface DayTotals extends Totals {
  date: string;
  meals: number;
}

/** Per-day totals for a date range (inclusive), one query. Days with no meals are absent. */
export async function getDailyTotals(db: D1Database, userId: string, from: string, to: string): Promise<DayTotals[]> {
  const { results } = await db
    .prepare(
      `SELECT m.local_date AS date,
              COUNT(DISTINCT m.id) AS meals,
              COALESCE(SUM(mi.calories_kcal), 0) AS calories,
              COALESCE(SUM(mi.protein_g), 0) AS protein,
              COALESCE(SUM(mi.carbs_g), 0) AS carbs,
              COALESCE(SUM(mi.fat_g), 0) AS fat
         FROM meals m LEFT JOIN meal_items mi ON mi.meal_id = m.id
        WHERE m.user_id = ? AND m.local_date BETWEEN ? AND ?
        GROUP BY m.local_date
        ORDER BY m.local_date ASC`
    )
    .bind(userId, from, to)
    .all<DayTotals>();
  return (results ?? []).map((r) => ({
    date: r.date,
    meals: Number(r.meals),
    calories: Math.round(Number(r.calories)),
    protein: Math.round(Number(r.protein)),
    carbs: Math.round(Number(r.carbs)),
    fat: Math.round(Number(r.fat)),
  }));
}

export async function deleteMeal(db: D1Database, userId: string, mealId: string): Promise<boolean> {
  const res = await db.prepare(`DELETE FROM meals WHERE id = ? AND user_id = ?`).bind(mealId, userId).run();
  return (res.meta?.changes ?? 0) > 0;
}

/** Replace a meal's items and/or slot. Ownership-checked; atomic. */
export async function updateMeal(
  db: D1Database,
  userId: string,
  mealId: string,
  patch: { slot?: MealSlot | null; name?: string | null; items?: NewItem[] }
): Promise<DiaryMeal | null> {
  const existing = await db
    .prepare(`SELECT id FROM meals WHERE id = ? AND user_id = ?`)
    .bind(mealId, userId)
    .first<{ id: string }>();
  if (!existing) return null;
  const stmts: D1PreparedStatement[] = [];
  if (patch.slot !== undefined)
    stmts.push(db.prepare(`UPDATE meals SET meal_slot = ? WHERE id = ? AND user_id = ?`).bind(patch.slot, mealId, userId));
  if (patch.name !== undefined)
    stmts.push(db.prepare(`UPDATE meals SET name = ? WHERE id = ? AND user_id = ?`).bind(patch.name, mealId, userId));
  if (patch.items) {
    stmts.push(db.prepare(`DELETE FROM meal_items WHERE meal_id = ?`).bind(mealId));
    for (const it of patch.items) stmts.push(itemStmt(db, mealId, it));
  }
  if (stmts.length) await db.batch(stmts);
  return getMeal(db, userId, mealId);
}

export async function deleteMealItem(db: D1Database, userId: string, itemId: string): Promise<boolean> {
  const res = await db
    .prepare(`DELETE FROM meal_items WHERE id = ? AND meal_id IN (SELECT id FROM meals WHERE user_id = ?)`)
    .bind(itemId, userId)
    .run();
  // A meal with no items left is removed so it doesn't linger as an empty row.
  await db
    .prepare(`DELETE FROM meals WHERE user_id = ? AND id NOT IN (SELECT DISTINCT meal_id FROM meal_items)`)
    .bind(userId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

function itemsForCopy(items: DiaryItem[]): NewItem[] {
  return items.map((i) => ({
    food_item_id: i.food_item_id,
    food_name: i.food_name,
    quantity: i.quantity,
    unit: i.unit,
    calories_kcal: i.calories_kcal,
    protein_g: i.protein_g,
    carbs_g: i.carbs_g,
    fat_g: i.fat_g,
    confidence: i.confidence,
    is_estimated: i.is_estimated === 1,
    preparation: i.preparation,
    food_source: i.food_source,
  }));
}

export async function copyMeal(
  db: D1Database,
  userId: string,
  tz: string,
  mealId: string,
  toDate: string,
  clientRequestId?: string | null
) {
  const src = await getMeal(db, userId, mealId);
  if (!src) return null;
  return createMeal(db, userId, tz, {
    localDate: toDate,
    slot: src.meal_slot,
    source: "COPY",
    name: src.name,
    clientRequestId,
    items: itemsForCopy(src.items),
  });
}

export async function copyDay(
  db: D1Database,
  userId: string,
  tz: string,
  fromDate: string,
  toDate: string,
  clientRequestId: string
): Promise<number> {
  const meals = await getDiary(db, userId, fromDate);
  let n = 0;
  for (const [idx, m] of meals.entries()) {
    if (m.items.length === 0) continue;
    // Derived per-meal request ids make the whole copy idempotent too.
    const res = await createMeal(db, userId, tz, {
      localDate: toDate,
      slot: m.meal_slot,
      source: "COPY",
      name: m.name,
      clientRequestId: `${clientRequestId}:${idx}`,
      items: itemsForCopy(m.items),
    });
    if (!res.duplicate) n++;
  }
  return n;
}

/** Recently eaten foods (for one-tap re-logging). */
export async function recentFoods(db: D1Database, userId: string, limit = 12) {
  const { results } = await db
    .prepare(
      `SELECT mi.food_name, mi.food_item_id, mi.quantity, mi.unit, mi.calories_kcal, mi.protein_g, mi.carbs_g, mi.fat_g,
              mi.food_source, COUNT(*) AS times, MAX(m.logged_at) AS last_at
         FROM meal_items mi JOIN meals m ON m.id = mi.meal_id
        WHERE m.user_id = ?
        GROUP BY mi.food_name, mi.quantity
        ORDER BY last_at DESC
        LIMIT ?`
    )
    .bind(userId, limit)
    .all<{
      food_name: string;
      food_item_id: string | null;
      quantity: number;
      unit: string;
      calories_kcal: number;
      protein_g: number;
      carbs_g: number;
      fat_g: number;
      food_source: FoodSource | null;
      times: number;
      last_at: string;
    }>();
  return results ?? [];
}

export async function recentMeals(db: D1Database, userId: string, limit = 8) {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.local_date, m.meal_slot, m.name, COUNT(mi.id) AS item_count,
              ROUND(SUM(mi.calories_kcal)) AS calories, ROUND(SUM(mi.protein_g)) AS protein,
              GROUP_CONCAT(mi.food_name, ', ') AS foods
         FROM meals m JOIN meal_items mi ON mi.meal_id = m.id
        WHERE m.user_id = ?
        GROUP BY m.id
        ORDER BY m.logged_at DESC
        LIMIT ?`
    )
    .bind(userId, limit)
    .all<{ id: string; local_date: string; meal_slot: MealSlot | null; name: string | null; item_count: number; calories: number; protein: number; foods: string }>();
  return results ?? [];
}
