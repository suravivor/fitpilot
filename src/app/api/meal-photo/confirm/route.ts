import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { getPhoto, markConfirmed } from "@/lib/repo/photos";
import { createMeal, defaultSlotFor, getDiary, getMeal, totalsOf } from "@/lib/repo/meals";
import { logItemSchema, resolveItems, UnresolvedItemError } from "@/lib/food/resolve";
import { recordCorrection } from "@/lib/repo/foods";
import { localMinutes } from "@/lib/time";

export const runtime = "edge";

const schema = z.object({
  photoId: z.string().min(1).max(64),
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).nullable().optional(),
  items: z.array(logItemSchema).min(1).max(20),
});

export const POST = withViewer(async ({ viewer, req }) => {
  const body = await readJson(req, schema);
  const db = getDb();

  // Ownership first — another user's photo id is simply "not found".
  const photo = await getPhoto(db, viewer.userId, body.photoId);
  if (!photo) return fail("NOT_FOUND", 404);

  // Idempotent: confirming the same photo twice never logs it twice.
  if (photo.status === "CONFIRMED" && photo.meal_id) {
    const meal = await getMeal(db, viewer.userId, photo.meal_id);
    if (meal) {
      const day = await getDiary(db, viewer.userId, meal.local_date);
      return json({ ok: true, duplicate: true, meal, totals: totalsOf(day) });
    }
  }

  let items;
  try {
    items = await resolveItems(
      db,
      viewer.userId,
      body.items.map((i) => ({ ...i, estimated: i.estimated ?? true }))
    );
  } catch (e) {
    if (e instanceof UnresolvedItemError) return fail("UNRESOLVED_ITEM", 422, { item: e.itemName });
    throw e;
  }

  const { meal, duplicate } = await createMeal(db, viewer.userId, viewer.tz, {
    slot: body.mealSlot ?? defaultSlotFor(localMinutes(new Date(), viewer.tz)),
    source: "PHOTO_AI",
    photoId: photo.id,
    clientRequestId: `photo:${photo.id}`, // natural idempotency key
    items,
  });
  await markConfirmed(db, viewer.userId, photo.id, meal.id);

  // Learn from what the user confirmed (their mapping + typical portion).
  if (!duplicate) {
    for (const it of body.items) {
      if (it.detectedName && it.foodId) {
        await recordCorrection(db, viewer.userId, it.detectedName, it.foodId, it.name, it.grams).catch(() => {});
      }
    }
  }

  const day = await getDiary(db, viewer.userId, meal.local_date);
  return json({ ok: true, duplicate, meal, totals: totalsOf(day) }, duplicate ? 200 : 201);
});
