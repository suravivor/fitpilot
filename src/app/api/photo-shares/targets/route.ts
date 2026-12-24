import { getDb } from "@/lib/cf";
import { json, withViewer } from "@/lib/api";
import { connectEnabled } from "@/lib/connect/config";
import { shareTargets } from "@/lib/connect/photo-share";

export const runtime = "edge";

/** The user's connections that can receive a meal photo, and whether "always send" is on for each. */
export const GET = withViewer(async ({ viewer }) => {
  if (!connectEnabled()) return json({ targets: [] });
  return json({ targets: await shareTargets(getDb(), viewer.userId) });
});
