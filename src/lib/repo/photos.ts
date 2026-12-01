// Meal photos: R2 storage (optional binding), analysis record, lifecycle.
import { newId } from "../ids";

export interface PhotoRow {
  id: string;
  user_id: string;
  meal_id: string | null;
  storage_key: string;
  status: "PENDING" | "CONFIRMED" | "DISCARDED";
  content_type: string | null;
  stored: number;
  model: string | null;
  analysis_json: string | null;
  deleted_at: string | null;
  created_at: string;
}

export function photoKey(userId: string, photoId: string) {
  return `u/${userId}/meals/${photoId}`;
}

export async function createPhoto(
  db: D1Database,
  bucket: R2Bucket | null,
  userId: string,
  bytes: Uint8Array,
  contentType: string
): Promise<PhotoRow> {
  const id = newId("mp");
  const key = photoKey(userId, id);
  let stored = 0;
  if (bucket) {
    try {
      await bucket.put(key, bytes, {
        httpMetadata: { contentType },
        customMetadata: { userId },
      });
      stored = 1;
    } catch (e) {
      console.error("[photos] R2 put failed", e);
    }
  }
  await db
    .prepare(
      `INSERT INTO meal_photos (id, user_id, storage_key, status, content_type, stored) VALUES (?, ?, ?, 'PENDING', ?, ?)`
    )
    .bind(id, userId, key, contentType, stored)
    .run();
  return (await getPhoto(db, userId, id))!;
}

export async function getPhoto(db: D1Database, userId: string, id: string): Promise<PhotoRow | null> {
  const row = await db.prepare(`SELECT * FROM meal_photos WHERE id = ? AND user_id = ?`).bind(id, userId).first<PhotoRow>();
  return row ?? null;
}

export async function saveAnalysis(db: D1Database, userId: string, id: string, model: string | null, raw: string, analysis: unknown) {
  await db
    .prepare(`UPDATE meal_photos SET model = ?, ai_raw_response = ?, analysis_json = ? WHERE id = ? AND user_id = ?`)
    .bind(model, raw.slice(0, 8000), analysis ? JSON.stringify(analysis) : null, id, userId)
    .run();
}

export async function markConfirmed(db: D1Database, userId: string, id: string, mealId: string) {
  await db
    .prepare(`UPDATE meal_photos SET status = 'CONFIRMED', meal_id = ? WHERE id = ? AND user_id = ?`)
    .bind(mealId, id, userId)
    .run();
}

export async function countRecentPhotos(db: D1Database, userId: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM meal_photos WHERE user_id = ? AND created_at >= datetime('now', '-1 day')`)
    .bind(userId)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/** Delete the image bytes (user request). The logged meal and its numbers stay. */
export async function deletePhotoBytes(db: D1Database, bucket: R2Bucket | null, userId: string, id: string): Promise<boolean> {
  const photo = await getPhoto(db, userId, id);
  if (!photo) return false;
  if (bucket && photo.stored) {
    try {
      await bucket.delete(photo.storage_key);
    } catch (e) {
      console.error("[photos] R2 delete failed", e);
      return false;
    }
  }
  await db
    .prepare(`UPDATE meal_photos SET stored = 0, deleted_at = datetime('now') WHERE id = ? AND user_id = ?`)
    .bind(id, userId)
    .run();
  return true;
}

/** Remove every stored photo of a user (account deletion). */
export async function deleteAllUserPhotos(db: D1Database, bucket: R2Bucket | null, userId: string) {
  if (!bucket) return;
  let cursor: string | undefined;
  do {
    const list = await bucket.list({ prefix: `u/${userId}/`, cursor });
    if (list.objects.length) await bucket.delete(list.objects.map((o) => o.key));
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
}
