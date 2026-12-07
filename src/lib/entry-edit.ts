// Editing ONE existing diary entry (meal item). Shared by the in-app edit (task 3.3) and by
// Connect "edit_entry" proposals (tasks 3.3/3.4), so both run the same rules:
// - content fields and the meal slot only; never the date, never deletion;
// - grams change → values recomputed from the food (or scaled for typed-in items);
// - typed-in values must be consistent (P×4 + C×4 + F×9 + Alcohol×7);
// - on approval the entry must still look like it did when the proposal was made, or the
//   change is refused as a conflict (never overwrites a newer edit).
import { z } from "zod";
import { alcoholFor, macrosFor, manualMacrosConsistent } from "@/lib/food/calc";
import { getFoodsByIds } from "@/lib/repo/foods";
import { newId } from "@/lib/ids";

export const SLOTS = ["breakfast", "lunch", "dinner", "snack"] as const;

export const entryChangesSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    grams: z.number().positive().max(5000).optional(),
    unitLabel: z.string().trim().min(1).max(24).nullable().optional(),
    unitCount: z.number().positive().max(100).nullable().optional(),
    calories: z.number().min(0).max(5000).optional(),
    protein: z.number().min(0).max(500).optional(),
    carbs: z.number().min(0).max(1000).optional(),
    fat: z.number().min(0).max(500).optional(),
    alcohol: z.number().min(0).max(300).optional(),
    mealSlot: z.enum(SLOTS).optional(),
  })
  .strict()
  .refine((c) => Object.keys(c).length > 0, { message: "NO_CHANGES" });
export type EntryChanges = z.infer<typeof entryChangesSchema>;

export interface EntrySnapshot {
  name: string;
  grams: number;
  unitLabel: string | null;
  unitCount: number | null;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  alcohol: number | null;
  mealSlot: string | null;
  date: string;
  foodId: string | null;
}

export class EntryEditError extends Error {
  constructor(public code: "NOT_FOUND" | "INCONSISTENT_MACROS" | "CONFLICT" | "NO_CHANGES") {
    super(code);
  }
}

const r1 = (n: number) => Math.round(n * 10) / 10;

interface Row {
  id: string;
  meal_id: string;
  food_item_id: string | null;
  food_name: string;
  quantity: number;
  unit_label: string | null;
  unit_count: number | null;
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  alcohol_g: number | null;
  meal_slot: string | null;
  local_date: string;
  item_count: number;
}

async function loadRow(db: D1Database, userId: string, entryId: string): Promise<Row | null> {
  return db
    .prepare(
      `SELECT i.id, i.meal_id, i.food_item_id, i.food_name, i.quantity, i.unit_label, i.unit_count, i.calories_kcal, i.protein_g, i.carbs_g, i.fat_g, i.alcohol_g,
              m.meal_slot, m.local_date, (SELECT COUNT(*) FROM meal_items x WHERE x.meal_id = i.meal_id) AS item_count
         FROM meal_items i JOIN meals m ON m.id = i.meal_id
        WHERE i.id = ? AND m.user_id = ?`
    )
    .bind(entryId, userId)
    .first<Row>();
}

function snap(r: Row): EntrySnapshot {
  return {
    name: r.food_name,
    grams: r1(r.quantity),
    unitLabel: r.unit_label,
    unitCount: r.unit_count,
    calories: r1(r.calories_kcal),
    protein: r1(r.protein_g),
    carbs: r1(r.carbs_g),
    fat: r1(r.fat_g),
    alcohol: r.alcohol_g == null ? null : r1(r.alcohol_g),
    mealSlot: r.meal_slot,
    date: r.local_date,
    foodId: r.food_item_id,
  };
}

export async function loadEntry(db: D1Database, userId: string, entryId: string): Promise<EntrySnapshot | null> {
  const r = await loadRow(db, userId, entryId);
  return r ? snap(r) : null;
}

const SNAPSHOT_KEYS: Array<keyof EntrySnapshot> = ["name", "grams", "unitLabel", "unitCount", "calories", "protein", "carbs", "fat", "alcohol", "mealSlot", "date"];
export function sameEntry(a: EntrySnapshot, b: EntrySnapshot): boolean {
  return SNAPSHOT_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));
}
export function changedFields(before: EntrySnapshot, after: EntrySnapshot): string[] {
  return SNAPSHOT_KEYS.filter((k) => (before[k] ?? null) !== (after[k] ?? null));
}

/** The entry as it would look after the change (pure calculation + one food lookup when grams change). */
export async function computeAfter(db: D1Database, userId: string, before: EntrySnapshot, c: EntryChanges): Promise<EntrySnapshot> {
  const after: EntrySnapshot = { ...before };
  if (c.name !== undefined) after.name = c.name;
  const macroKeys = (["calories", "protein", "carbs", "fat", "alcohol"] as const).filter((k) => c[k] !== undefined);
  if (c.grams !== undefined && c.grams !== before.grams) {
    after.grams = r1(c.grams);
    if (!macroKeys.length) {
      const food = before.foodId ? (await getFoodsByIds(db, userId, [before.foodId])).get(before.foodId) : undefined;
      if (food) {
        const m = macrosFor(food, c.grams);
        Object.assign(after, { calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat, alcohol: alcoholFor(food, c.grams) });
      } else if (before.grams > 0) {
        const k = c.grams / before.grams;
        Object.assign(after, { calories: Math.round(before.calories * k), protein: r1(before.protein * k), carbs: r1(before.carbs * k), fat: r1(before.fat * k), alcohol: before.alcohol == null ? null : r1(before.alcohol * k) });
      }
    }
  }
  for (const k of macroKeys) (after as unknown as Record<string, number>)[k] = r1(c[k] as number);
  if (c.unitLabel !== undefined) after.unitLabel = c.unitLabel;
  if (c.unitCount !== undefined) after.unitCount = c.unitCount;
  if (c.grams !== undefined && c.unitLabel === undefined && c.unitCount === undefined && before.unitLabel && before.unitCount && before.grams > 0) {
    // keep the household unit in step with the new amount (2 slices → 3 slices)
    after.unitCount = r1((before.unitCount * c.grams) / before.grams);
  }
  if (c.mealSlot !== undefined) after.mealSlot = c.mealSlot;
  if (macroKeys.length && !manualMacrosConsistent({ calories: after.calories, protein: after.protein, carbs: after.carbs, fat: after.fat, alcohol: after.alcohol })) {
    throw new EntryEditError("INCONSISTENT_MACROS");
  }
  if (!changedFields(before, after).length) throw new EntryEditError("NO_CHANGES");
  return after;
}

/**
 * Writes the change. When `expected` is given (approval of a proposal), the entry must still
 * match it exactly, otherwise CONFLICT and nothing is written. The date never changes.
 */
export async function applyEntry(db: D1Database, userId: string, entryId: string, after: EntrySnapshot, expected?: EntrySnapshot): Promise<{ entryId: string; mealId: string }> {
  const row = await loadRow(db, userId, entryId);
  if (!row) throw new EntryEditError("NOT_FOUND");
  const current = snap(row);
  if (expected && !sameEntry(current, expected)) throw new EntryEditError("CONFLICT");
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE meal_items SET food_name = ?, quantity = ?, unit_label = ?, unit_count = ?, calories_kcal = ?, protein_g = ?, carbs_g = ?, fat_g = ?, alcohol_g = ? WHERE id = ?`
      )
      .bind(after.name.slice(0, 120), after.grams, after.unitLabel, after.unitLabel ? after.unitCount : null, after.calories, after.protein, after.carbs, after.fat, after.alcohol, entryId),
  ];
  let mealId = row.meal_id;
  if (after.mealSlot !== current.mealSlot && after.mealSlot) {
    if (row.item_count <= 1) {
      stmts.push(db.prepare(`UPDATE meals SET meal_slot = ? WHERE id = ? AND user_id = ?`).bind(after.mealSlot, row.meal_id, userId));
    } else {
      // Move just this item: into an existing meal in that slot on the same date, or a new one.
      const target = await db
        .prepare(`SELECT id FROM meals WHERE user_id = ? AND local_date = ? AND meal_slot = ? ORDER BY logged_at ASC LIMIT 1`)
        .bind(userId, row.local_date, after.mealSlot)
        .first<{ id: string }>();
      mealId = target?.id ?? newId("meal");
      if (!target)
        stmts.push(
          db
            .prepare(`INSERT INTO meals (id, user_id, logged_at, local_date, meal_slot, source) VALUES (?, ?, ?, ?, ?, 'MANUAL')`)
            .bind(mealId, userId, `${row.local_date}T12:00:00.000Z`, row.local_date, after.mealSlot)
        );
      stmts.push(db.prepare(`UPDATE meal_items SET meal_id = ? WHERE id = ?`).bind(mealId, entryId));
    }
  }
  await db.batch(stmts);
  return { entryId, mealId };
}
