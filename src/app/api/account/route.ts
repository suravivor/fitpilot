import { z } from "zod";
import { getDb, getPhotos } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { deleteAllUserPhotos } from "@/lib/repo/photos";
import { verifyPassword } from "@/lib/auth";
import { DELETE_MAX_FAILURES, isLimited, recordFailure } from "@/lib/ratelimit";

export const runtime = "edge";

const schema = z.object({ password: z.string().min(1).max(200), confirm: z.literal("DELETE") });

/**
 * Permanently deletes the account: photos in R2 first, then the user row
 * (every table references users with ON DELETE CASCADE).
 */
export const DELETE = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const db = getDb();
  const limits = [{ key: `del:${viewer.userId}`, max: DELETE_MAX_FAILURES }];
  if (await isLimited(db, limits)) return fail("TOO_MANY_ATTEMPTS", 429);
  const row = await db.prepare(`SELECT password_hash FROM users WHERE id = ?`).bind(viewer.userId).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(b.password, row.password_hash)).ok) {
    await recordFailure(db, limits);
    return fail("WRONG_PASSWORD", 403);
  }
  await deleteAllUserPhotos(db, getPhotos(), viewer.userId);
  await db.prepare(`PRAGMA foreign_keys = ON`).run().catch(() => {});
  await db.prepare(`DELETE FROM users WHERE id = ?`).bind(viewer.userId).run();
  return json({ ok: true });
});
