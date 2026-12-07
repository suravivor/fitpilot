// Credentials-based auth (email + password), self-hosted, free — no third
// party auth service. Session is a signed JWT cookie (edge-compatible,
// works on Cloudflare Pages/Workers where there's no server-side session
// store by default).
import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { getDb, getVar } from "./cf";
import { hashPasswordWith, verifyPasswordWith, type VerifyResult } from "./password";
import { clearFailures, clientIp, isLimited, loginLimits, recordFailure } from "./ratelimit";
import { getUserByEmail } from "./db";
import { consumeTicket } from "./oauth/flow";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      locale: string;
    } & DefaultSession["user"];
  }
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  session: { strategy: "jwt" },
  pages: {
    signIn: "/login",
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      authorize: async (credentials, request) => {
        const email = credentials?.email as string | undefined;
        const password = credentials?.password as string | undefined;
        if (!email || !password || password.length > 200) return null;

        const db = getDb();
        const limits = loginLimits(email, clientIp(request));
        // Checked before hashing: a locked-out attacker costs almost no CPU.
        if (await isLimited(db, limits)) {
          console.warn("[auth] sign-in rate limited");
          return null;
        }

        const user = await getUserByEmail(db, email);
        const result = user ? await verifyPassword(password, user.password_hash) : null;
        if (!user || !result?.ok) {
          if (result && !result.ok && result.reason === "legacy_hash") console.warn("[auth] legacy bcrypt hash rejected", user?.id);
          await recordFailure(db, limits);
          return null;
        }
        await clearFailures(db, limits[0].key);

        return {
          id: user.id,
          email: user.email,
          name: user.display_name ?? undefined,
          locale: user.locale,
        };
      },
    }),
    // Sign in with Google/Apple: the OAuth callback already verified a LINKED identity and issued a
    // one-time ticket (hash stored, 2 minutes). Here the ticket becomes the normal session.
    Credentials({
      id: "oauth-ticket",
      credentials: { ticket: { label: "Ticket", type: "text" } },
      authorize: async (credentials) => {
        const ticket = credentials?.ticket as string | undefined;
        if (!ticket) return null;
        const db = getDb();
        const userId = await consumeTicket(db, ticket);
        if (!userId) return null;
        const user = await db.prepare(`SELECT id, email, display_name, locale FROM users WHERE id = ?`).bind(userId).first<{ id: string; email: string; display_name: string | null; locale: string }>();
        return user ? { id: user.id, email: user.email, name: user.display_name ?? undefined, locale: user.locale } : null;
      },
    }),
  ],
  callbacks: {
    jwt: async ({ token, user }) => {
      if (user) {
        token.id = (user as { id: string }).id;
        token.locale = (user as { locale?: string }).locale ?? "he";
      }
      return token;
    },
    session: async ({ session, token }) => {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.locale = (token.locale as string) ?? "he";
      }
      return session;
    },
  },
  trustHost: true,
});

/** PBKDF2-SHA256 + pepper (see src/lib/password.ts). Throws if PASSWORD_PEPPER is not configured. */
export async function hashPassword(password: string): Promise<string> {
  return hashPasswordWith(password, getVar("PASSWORD_PEPPER"));
}

export async function verifyPassword(password: string, stored: string): Promise<VerifyResult> {
  return verifyPasswordWith(password, stored, getVar("PASSWORD_PEPPER"));
}
