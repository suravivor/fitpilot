import { z } from "zod";
import { getDb, getPhotos } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { deleteAllUserPhotos } from "@/lib/repo/photos";
import { verifyPassword } from "@/lib/auth";
import { DELETE_MAX_FAILURES, isLimited, recordFailure } from "@/lib/ratelimit";

export const runtime = "edge";

// Password accounts confirm with the password. Accounts opened with Google have no password: they confirm by
// typing the account's own e-mail (the session already proves who they are; this guards against a mis-tap).
const schema = z.object({ password: z.string().max(200).optional(), email: z.string().max(254).optional(), confirm: z.literal("DELETE") });

const hasPassword = (hash: string | null | undefined) => !!hash && hash.length > 10;

/**
 * Permanently deletes the account: photos in R2 first, then the user row
 * (every table references users with ON DELETE CASCADE).
 */
export const DELETE = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const db = getDb();
  const limits = [{ key: `del:${viewer.userId}`, max: DELETE_MAX_FAILURES }];
  if (await isLimited(db, limits)) return fail("TOO_MANY_ATTEMPTS", 429);
  const row = await db.prepare(`SELECT email, password_hash FROM users WHERE id = ?`).bind(viewer.userId).first<{ email: string; password_hash: string }>();
  const confirmed = !row
    ? false
    : hasPassword(row.password_hash)
      ? !!b.password && (await verifyPassword(b.password, row.password_hash)).ok
      : !!b.email && b.email.toLowerCase().trim() === row.email.toLowerCase();
  if (!confirmed) {
    await recordFailure(db, limits);
    return fail("WRONG_PASSWORD", 403);
  }
  await deleteAllUserPhotos(db, getPhotos(), viewer.userId);
  await db.prepare(`PRAGMA foreign_keys = ON`).run().catch(() => {});
  await db.prepare(`DELETE FROM users WHERE id = ?`).bind(viewer.userId).run();
  return json({ ok: true });
});
