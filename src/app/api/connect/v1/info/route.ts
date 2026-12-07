import { connectEnabled } from "@/lib/connect/config";
import { cjson } from "@/lib/connect/http";
import { GUIDE_PATH, VAULT_ITEM_NAME } from "@/lib/connect/activation";

export const runtime = "edge";

/** Public, unauthenticated description of the integration. No user data, no secrets. */
export async function GET(req: Request) {
  const base = new URL(req.url).origin;
  return cjson({
    service: "fitpilot",
    version: "v1",
    enabled: connectEnabled(),
    auth: "bearer",
    vaultItem: VAULT_ITEM_NAME,
    guide: `${base}${GUIDE_PATH}`,
    openapi: `${base}/api/connect/v1/openapi`,
    firstCall: `${base}/api/connect/v1/tools/get_today?format=text`,
    writes: "proposals only; every change is approved by the user inside FitPilot",
  });
}
