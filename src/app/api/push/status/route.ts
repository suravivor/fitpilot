import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { pushStatus } from "@/lib/repo/coach";
import { vapidKeys } from "@/lib/coach/engine";
import { vapidPairValid } from "@/lib/push/webpush";

export const runtime = "edge";

// POST (not GET) so this browser's push endpoint never appears in a URL or access log.
const schema = z.object({ endpoint: z.string().url().max(1000).nullable().optional() }).strict();

/** Push diagnostics for the signed-in user: server keys present (no values), devices, last result. Read-only. */
export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const st = await pushStatus(getDb(), viewer.userId, b.endpoint ?? null);
  const keys = vapidKeys();
  // serverKeysValid: the key pair really matches (a "configured" but mismatched pair fails every send).
  return json({ serverConfigured: !!keys, serverKeysValid: keys ? await vapidPairValid(keys) : false, publicKey: keys?.publicKey ?? null, ...st });
});
