import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { connectEnabled } from "@/lib/connect/config";
import { isSameOrigin } from "@/lib/connect/origin";
import { createShare, normPortion, ShareError } from "@/lib/connect/photo-share";
import { isValidDateStr, todayLocal } from "@/lib/time";

export const runtime = "edge";

const SLOTS = ["breakfast", "lunch", "dinner", "snack"];

/**
 * Sends ONE meal photo to ONE connected assistant — only after the user's explicit consent on the consent sheet
 * (consent=once|always), or a standing "always" they chose before. Same-origin only. Nothing is logged to the
 * diary here: the assistant's answer comes back as a pending proposal.
 */
export const POST = withViewer(async ({ viewer, req }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const form = await req.formData().catch(() => null);
  const file = form?.get("photo");
  if (!form || !file || typeof file === "string") return fail("NO_PHOTO", 400);
  const today = todayLocal(viewer.tz);
  const date = String(form.get("date") ?? "");
  const slot = String(form.get("mealSlot") ?? "");
  const consentRaw = String(form.get("consent") ?? "");
  try {
    const share = await createShare(getDb(), viewer.userId, {
      tokenId: String(form.get("tokenId") ?? ""),
      bytes: new Uint8Array(await (file as File).arrayBuffer()),
      contentType: (file as File).type || "image/jpeg",
      date: isValidDateStr(date) && date <= today ? date : today,
      mealSlot: SLOTS.includes(slot) ? slot : null,
      serving: form.get("serving") === "shared" ? "shared" : "personal",
      portion: normPortion(form.get("portion")),
      consent: consentRaw === "once" || consentRaw === "always" ? consentRaw : null,
      photoId: typeof form.get("photoId") === "string" ? String(form.get("photoId")).slice(0, 64) || null : null,
    });
    return json({ ok: true, shareId: share.id, expiresAt: share.expires_at, consent: share.consent }, 201);
  } catch (e) {
    if (e instanceof ShareError) return fail(e.code, e.code === "TOO_LARGE" ? 413 : e.code === "BAD_TYPE" ? 415 : e.code === "NO_CONSENT" ? 403 : 404);
    throw e;
  }
});
