import { NextResponse } from "next/server";
import { getDb } from "@/lib/cf";
import { createUser, getUserByEmail } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { PepperMissingError } from "@/lib/password";
import { signupSchema } from "@/lib/password-policy";

export const runtime = "edge";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    // Machine-readable code (INVALID_EMAIL / PASSWORD_TOO_SHORT / PASSWORD_TOO_LONG); the client maps it to text.
    const issue = parsed.error.issues[0];
    const code = issue?.path[0] === "email" ? "INVALID_EMAIL" : issue?.message ?? "SIGNUP_FAILED";
    return NextResponse.json({ error: code }, { status: 400 });
  }

  const db = getDb();
  const existing = await getUserByEmail(db, parsed.data.email);
  if (existing) {
    return NextResponse.json({ error: "EMAIL_TAKEN" }, { status: 409 });
  }

  let passwordHash: string;
  try {
    passwordHash = await hashPassword(parsed.data.password);
  } catch (e) {
    if (e instanceof PepperMissingError) {
      console.error("[signup] PASSWORD_PEPPER is not configured");
      return NextResponse.json({ error: "SERVER_NOT_CONFIGURED" }, { status: 503 });
    }
    throw e;
  }
  const user = await createUser(db, parsed.data.email, passwordHash);

  return NextResponse.json({ ok: true, userId: user.id });
}
