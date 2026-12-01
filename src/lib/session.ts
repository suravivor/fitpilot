// Resolves the signed-in user's id from the session cookie.
//
// NextAuth's `auth()` works in server pages, but inside route handlers on
// this runtime (next-on-pages) it can return null even with a valid
// session cookie. So: try auth(), then fall back to decoding the same
// signed JWT cookie with getToken() — same secret, same token, no weaker
// check. Both the secure (__Secure-) and plain cookie names are tried, so
// it works on https production and http local dev.
import { headers } from "next/headers";
import { getToken } from "next-auth/jwt";
import { auth } from "./auth";

export async function getUserId(): Promise<string | null> {
  const session = await auth().catch(() => null);
  if (session?.user?.id) return session.user.id;
  const secret = process.env.AUTH_SECRET;
  if (!secret) return null;
  let h: Headers;
  try {
    h = headers() as unknown as Headers;
  } catch {
    return null;
  }
  for (const secureCookie of [true, false]) {
    const token = await getToken({ req: { headers: h }, secret, secureCookie }).catch(() => null);
    const id = (token?.id as string | undefined) ?? token?.sub;
    if (id) return id;
  }
  return null;
}
