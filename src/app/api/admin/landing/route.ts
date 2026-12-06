import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { isAdmin } from "@/lib/admin";
import { isSameOrigin } from "@/lib/connect/origin";
import { landingSchema } from "@/lib/landing/schema";
import { discardLandingDraft, getAdminLanding, publishLanding, saveLandingDraft, undoLandingPublish } from "@/lib/landing/repo";

export const runtime = "edge";

// Owner-only (ADMIN_EMAILS). Anyone else gets 404, as for the /admin page.
// Writes also require a same-origin request.

export const GET = withViewer(async ({ viewer }) => {
  if (!isAdmin(viewer.email)) return fail("NOT_FOUND", 404);
  return json(await getAdminLanding(getDb()));
});

/** Save draft. Never affects the live page. */
export const PUT = withViewer(async ({ viewer, req }) => {
  if (!isAdmin(viewer.email)) return fail("NOT_FOUND", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const body = await req.json().catch(() => null);
  const parsed = landingSchema.safeParse((body as { content?: unknown } | null)?.content);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return fail("INVALID_CONTENT", 400, { path: i?.path.join("."), reason: i?.message });
  }
  await saveLandingDraft(getDb(), viewer.userId, parsed.data);
  return json({ ok: true, state: await getAdminLanding(getDb()) });
});

const actionSchema = z.object({ action: z.enum(["publish", "discard", "undo"]) }).strict();

/** publish (draft → live), discard (draft ← live), undo (live ← previous). */
export const POST = withViewer(async ({ viewer, req }) => {
  if (!isAdmin(viewer.email)) return fail("NOT_FOUND", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const { action } = await readJson(req, actionSchema);
  const db = getDb();
  if (action === "publish" && !(await publishLanding(db, viewer.userId))) return fail("NO_DRAFT", 409);
  if (action === "undo" && !(await undoLandingPublish(db, viewer.userId))) return fail("NOTHING_TO_UNDO", 409);
  if (action === "discard") await discardLandingDraft(db);
  return json({ ok: true, state: await getAdminLanding(db) });
});
