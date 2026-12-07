// Google returns here with GET, Apple with a form POST. Account rules (incl. Google sign-up) in lib/oauth/flow.ts.
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDb } from "@/lib/cf";
import { getUserId } from "@/lib/session";
import { handleCallback, isProvider, providerConfig } from "@/lib/oauth/flow";

export const runtime = "edge";

async function handle(req: Request, provider: string, params: URLSearchParams) {
  const origin = new URL(req.url).origin;
  if (!isProvider(provider)) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const cfg = providerConfig(provider);
  if (!cfg) return NextResponse.json({ error: "NOT_CONFIGURED" }, { status: 404 });
  const r = await handleCallback(
    getDb(),
    provider,
    { code: params.get("code"), state: params.get("state"), cookieState: cookies().get("fp_oauth_state")?.value ?? null, providerError: params.get("error"), sessionUserId: await getUserId().catch(() => null), origin },
    cfg
  );
  let to: URL;
  if (r.kind === "linked") to = new URL(`/settings?signin=linked-${provider}#signin-methods`, origin);
  // The ticket travels in the fragment: never sent to a server or written to a log.
  // Deletion still off: Google sent a valid, fresh auth_time for the linked identity — reported, nothing issued.
  else if (r.kind === "reauth_checked") to = new URL(`/settings?reauth=checked_ok#delete-account`, origin);
  else if (r.kind === "reauth") to = new URL(`/settings#reauth=${encodeURIComponent(r.ticket)}`, origin);
  else if (r.kind === "login") to = new URL(`/login/oauth#t=${encodeURIComponent(r.ticket)}${r.created ? "&new=1" : ""}`, origin);
  else to = new URL(r.mode === "link" ? `/settings?signin=${r.code}#signin-methods` : r.mode === "reauth" ? `/settings?reauth=${r.code}#delete-account` : `/${r.mode === "signup" ? "signup" : "login"}?oauth=${r.code}`, origin);
  // 303: after Apple's POST the browser must GET the next page.
  const res = NextResponse.redirect(to, 303);
  res.cookies.set("fp_oauth_state", "", { path: "/api/oauth", maxAge: 0 });
  return res;
}

export async function GET(req: Request, { params }: { params: { provider: string } }) {
  return handle(req, params.provider, new URL(req.url).searchParams);
}
export async function POST(req: Request, { params }: { params: { provider: string } }) {
  const form = await req.formData().catch(() => null);
  const q = new URLSearchParams();
  for (const k of ["code", "state", "error"]) { const v = form?.get(k); if (typeof v === "string") q.set(k, v); }
  return handle(req, params.provider, q);
}
