import { getDb } from "@/lib/cf";
import { json, withViewer } from "@/lib/api";
import { markAllRead } from "@/lib/repo/coach";

export const runtime = "edge";

export const POST = withViewer(async ({ viewer }) => {
  await markAllRead(getDb(), viewer.userId);
  return json({ ok: true });
});
