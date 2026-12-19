// GET: the signed-in user's linked sign-in methods + which providers are configured.
// DELETE ?id=…: unlink one — refused if it is the last way into the account.
import { NextResponse } from "next/server";
import { getDb } from "@/lib/cf";
import { getUserId } from "@/lib/session";
import { isSameOrigin } from "@/lib/connect/origin";
import { listIdentities, PROVIDERS, providerConfig, unlinkIdentity } from "@/lib/oauth/flow";

export const runtime = "edge";

export async function GET() {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const db = getDb();
  const [ids, pw] = await Promise.all([listIdentities(db, userId), db.prepare(`SELECT length(password_hash) AS n FROM users WHERE id = ?`).bind(userId).first<{ n: number | null }>()]);
  return NextResponse.json({
    configured: Object.fromEntries(PROVIDERS.map((p) => [p, !!providerConfig(p)])),
    // The truth for "Email & password": a real password hash exists (Google-only accounts have none).
    hasPassword: Number(pw?.n ?? 0) > 10,
    identities: ids.map((i) => ({ id: i.id, provider: i.provider, email: i.email_is_private ? null : i.email, privateEmail: !!i.email_is_private, linkedAt: i.created_at, lastLoginAt: i.last_login_at })),
  });
}

export async function DELETE(req: Request) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!isSameOrigin(req)) return NextResponse.json({ error: "FORBIDDEN_ORIGIN" }, { status: 403 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const r = await unlinkIdentity(getDb(), userId, id);
  if (r === "ok") return NextResponse.json({ ok: true });
  return NextResponse.json({ error: r === "last_method" ? "LAST_SIGNIN_METHOD" : "NOT_FOUND" }, { status: r === "last_method" ? 409 : 404 });
}
