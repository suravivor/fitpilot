import { z } from "zod";
import { getDb, getVar } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { connectEnabled } from "@/lib/connect/config";
import { DEFAULT_CONNECTION_NAME } from "@/lib/connect/tokens";
import { createPairing, PAIRING_TTL_MINUTES } from "@/lib/connect/pairing";
import { pairingMessage, whatsappLink } from "@/lib/connect/activation";
import { isSameOrigin } from "@/lib/connect/origin";

export const runtime = "edge";

const schema = z.object({ name: z.string().trim().min(1).max(40).optional() }).strict();

/**
 * One tap from the signed-in user's own page: a one-time code (10 minutes) and the prefilled WhatsApp message.
 * Created ONLY on an explicit same-origin POST (never on page load). Minimal default permissions.
 */
export const POST = withViewer(async ({ viewer, req }) => {
  if (!connectEnabled()) return fail("CONNECT_DISABLED", 404);
  if (!isSameOrigin(req)) return fail("FORBIDDEN_ORIGIN", 403);
  const b = await readJson(req, schema);
  const name = b.name ?? DEFAULT_CONNECTION_NAME;
  const r = await createPairing(getDb(), viewer.userId, { name });
  if (!r.ok) return fail(r.code, 409);
  const message = pairingMessage(new URL(req.url).origin, r.code);
  return json({ ok: true, id: r.id, code: r.code, expiresAt: r.expiresAt, ttlMinutes: PAIRING_TTL_MINUTES, scopes: r.scopes, name, message, whatsappUrl: whatsappLink(message, getVar("CONNECT_ASSISTANT_WHATSAPP")) }, 201);
});
