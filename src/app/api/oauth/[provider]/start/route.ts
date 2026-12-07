// GET /api/oauth/{google|apple}/start?mode=link|login
// link: only for a signed-in user (from Settings). login: from the sign-in page.
import { NextResponse } from "next/server";
import { getDb } from "@/lib/cf";
import { getUserId } from "@/lib/session";
import { isProvider, providerConfig, startFlow, STATE_TTL_SEC } from "@/lib/oauth/flow";

export const runtime = "edge";

export async function GET(req: Request, { params }: { params: { provider: string } }) {
  const p = params.provider;
  if (!isProvider(p)) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const cfg = providerConfig(p);
  if (!cfg) return NextResponse.json({ error: "NOT_CONFIGURED" }, { status: 404 });
  const url = new URL(req.url);
  const mode = url.searchParams.get("mode") === "link" ? "link" : "login";
  const userId = await getUserId();
  if (mode === "link" && !userId) return NextResponse.redirect(new URL("/login?next=/settings", url.origin));
  const { url: to, state } = await startFlow(getDb(), p, mode, userId, url.origin, cfg);
  const res = NextResponse.redirect(to);
  // SameSite=None: Apple returns with a cross-site POST. HttpOnly + Secure + narrow path + 10 minutes.
  res.cookies.set("fp_oauth_state", state, { httpOnly: true, secure: url.protocol === "https:", sameSite: url.protocol === "https:" ? "none" : "lax", path: "/api/oauth", maxAge: STATE_TTL_SEC });
  return res;
}
