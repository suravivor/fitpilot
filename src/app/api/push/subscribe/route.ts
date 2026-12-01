import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { deletePushSub, savePushSub, updateSettingsSafe } from "@/lib/repo/push-helpers";

export const runtime = "edge";

const schema = z.object({
  endpoint: z.string().url().max(1000).refine((u) => u.startsWith("https://"), "https only"),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const db = getDb();
  await savePushSub(db, viewer.userId, { endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth, userAgent: req.headers.get("user-agent") });
  await updateSettingsSafe(db, viewer.userId, { notifications_enabled: 1 });
  return json({ ok: true });
});

const delSchema = z.object({ endpoint: z.string().max(1000) });

export const DELETE = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, delSchema);
  await deletePushSub(getDb(), viewer.userId, b.endpoint);
  return json({ ok: true });
});
