import { z } from "zod";
import { consumeReauthTicket, reauthDeleteEnabled } from "@/lib/oauth/flow";
import { getDb, getPhotos } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { deleteAllUserPhotos } from "@/lib/repo/photos";
import { verifyPassword } from "@/lib/auth";
import { DELETE_MAX_FAILURES, isLimited, recordFailure } from "@/lib/ratelimit";

export const runtime = "edge";

// Password accounts confirm with the password. Accounts without a password (opened with Google) confirm by signing
// in again with the linked provider: a single-use re-verification ticket (10 minutes, this user only).
const schema = z.object({ password: z.string().max(200).optional(), reauth: z.string().max(100).optional(), confirm: z.literal("DELETE") });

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
  // Accounts without a password: deletion is closed on the server until Google re-verification is switched on.
  if (row && !hasPassword(row.password_hash) && !reauthDeleteEnabled()) return fail("DELETE_UNAVAILABLE", 403);
  const confirmed = !row
    ? false
    : hasPassword(row.password_hash)
      ? !!b.password && (await verifyPassword(b.password, row.password_hash)).ok
      : reauthDeleteEnabled() && !!b.reauth && (await consumeReauthTicket(db, viewer.userId, b.reauth));
  if (!confirmed) {
    await recordFailure(db, limits);
    return fail("WRONG_PASSWORD", 403);
  }
  await deleteAllUserPhotos(db, getPhotos(), viewer.userId);
  await db.prepare(`PRAGMA foreign_keys = ON`).run().catch(() => {});
  await db.prepare(`DELETE FROM users WHERE id = ?`).bind(viewer.userId).run();
  return json({ ok: true });
});
