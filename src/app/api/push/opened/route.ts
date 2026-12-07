// POST /api/push/opened {nid} — the service worker reports a tap on a notification.
// Only the signed-in owner's notification changes; the first tap counts. The coach message with the same
// event id is marked read (the user saw it), so the learning coach and engagement limits see it too.
import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { markPushOpened } from "@/lib/repo/coach";

export const runtime = "edge";
const schema = z.object({ nid: z.string().min(3).max(64) });

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  return json({ ok: true, recorded: await markPushOpened(getDb(), viewer.userId, b.nid) });
});
