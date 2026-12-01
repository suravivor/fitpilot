import { getVar } from "@/lib/cf";
import { json, withViewer } from "@/lib/api";

export const runtime = "edge";

export const GET = withViewer(async () => {
  const key = getVar("VAPID_PUBLIC_KEY");
  return json({ publicKey: key ?? null, configured: !!key && !!getVar("VAPID_PRIVATE_KEY") });
});
