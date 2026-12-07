// Sign in with Google / Apple — ONLY as an extra way into an EXISTING FitPilot account.
//
// Rules (security):
//  • Linking happens only from Settings, by a signed-in user. The provider identity (provider + "sub") is stored;
//    the e-mail is never used to find or merge accounts (no takeover through a matching address).
//  • Signing in with a provider works only for an identity that was linked before. An unknown identity never
//    creates a user and never attaches to an account — the user is told to sign in with the password and link it.
//  • One identity belongs to one account. Linking an identity that belongs to another account is refused.
//  • Unlinking is allowed only while another way in remains (the password, or another linked provider).
//  • Every round trip has a single-use state (CSRF), a nonce (replay) and, for Google, PKCE. Max 10 minutes.
//  • The callback never creates the session itself: it issues a one-time ticket (stored as a hash, valid 2 minutes)
//    that the normal NextAuth sign-in exchanges — so sessions are created in exactly one place.
import { newId } from "@/lib/ids";
import { getVar } from "@/lib/cf";
import { randomToken, sha256b64url, signEs256, verifyIdToken, type IdClaims, type Jwks } from "./jwt";

export type Provider = "google" | "apple";
export type Mode = "link" | "login";
export const PROVIDERS: Provider[] = ["google", "apple"];
export const STATE_TTL_SEC = 600;
export const TICKET_TTL_SEC = 120;

interface ProviderDef {
  authUrl: string;
  tokenUrl: string;
  jwksUrl: string;
  issuers: string[];
  scope: string;
  pkce: boolean;
  formPost: boolean;
}
export const DEFS: Record<Provider, ProviderDef> = {
  google: {
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    jwksUrl: "https://www.googleapis.com/oauth2/v3/certs",
    issuers: ["https://accounts.google.com", "accounts.google.com"],
    scope: "openid email",
    pkce: true,
    formPost: false,
  },
  apple: {
    authUrl: "https://appleid.apple.com/auth/authorize",
    tokenUrl: "https://appleid.apple.com/auth/token",
    jwksUrl: "https://appleid.apple.com/auth/keys",
    issuers: ["https://appleid.apple.com"],
    scope: "email", // Apple requires response_mode=form_post when any scope is requested
    pkce: false,
    formPost: true,
  },
};

export interface ProviderConfig {
  clientId: string;
  clientSecret: () => Promise<string>;
}

/** Null when the provider is not configured: its buttons are hidden and its routes answer 404. */
export function providerConfig(p: Provider, env: (k: string) => string | undefined = (k) => getVar(k as never)): ProviderConfig | null {
  if (p === "google") {
    const id = env("GOOGLE_CLIENT_ID");
    const secret = env("GOOGLE_CLIENT_SECRET");
    return id && secret ? { clientId: id, clientSecret: async () => secret } : null;
  }
  const sid = env("APPLE_SERVICES_ID");
  const team = env("APPLE_TEAM_ID");
  const kid = env("APPLE_KEY_ID");
  const pem = env("APPLE_PRIVATE_KEY");
  if (!sid || !team || !kid || !pem) return null;
  return {
    clientId: sid,
    clientSecret: async () => {
      const now = Math.floor(Date.now() / 1000);
      return signEs256({ kid }, { iss: team, iat: now, exp: now + 300, aud: "https://appleid.apple.com", sub: sid }, pem);
    },
  };
}

export function isProvider(p: string): p is Provider {
  return (PROVIDERS as string[]).includes(p);
}

export const redirectUri = (origin: string, p: Provider) => `${origin}/api/oauth/${p}/callback`;

// ───────────────────────── start
export async function startFlow(
  db: D1Database,
  p: Provider,
  mode: Mode,
  userId: string | null,
  origin: string,
  cfg: ProviderConfig
): Promise<{ url: string; state: string }> {
  if (mode === "link" && !userId) throw new Error("link requires a signed-in user");
  const state = randomToken();
  const verifier = randomToken(48);
  const nonce = randomToken();
  await db.prepare(`DELETE FROM oauth_states WHERE created_at < datetime('now', '-1 hour')`).run();
  await db
    .prepare(`INSERT INTO oauth_states (state, provider, mode, user_id, verifier, nonce) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(state, p, mode, mode === "link" ? userId : null, verifier, nonce)
    .run();
  const d = DEFS[p];
  const q = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: redirectUri(origin, p), response_type: "code", scope: d.scope, state, nonce });
  if (d.pkce) { q.set("code_challenge", await sha256b64url(verifier)); q.set("code_challenge_method", "S256"); }
  if (d.formPost) q.set("response_mode", "form_post");
  if (p === "google") q.set("prompt", "select_account");
  return { url: `${d.authUrl}?${q}`, state };
}

// ───────────────────────── callback
export type CallbackResult =
  | { kind: "linked"; provider: Provider }
  | { kind: "login"; provider: Provider; ticket: string }
  | { kind: "error"; mode: Mode | null; code: "state" | "expired" | "provider" | "token" | "not_linked" | "linked_elsewhere" | "session_mismatch" };

export async function handleCallback(
  db: D1Database,
  p: Provider,
  input: { code: string | null; state: string | null; cookieState: string | null; providerError?: string | null; sessionUserId: string | null; origin: string },
  cfg: ProviderConfig,
  fetchImpl: typeof fetch = fetch
): Promise<CallbackResult> {
  // 1. The state must exist, match the browser's cookie, belong to this provider, and be used once.
  if (!input.state || !input.cookieState || input.state !== input.cookieState) return { kind: "error", mode: null, code: "state" };
  const row = await db
    .prepare(`DELETE FROM oauth_states WHERE state = ? AND provider = ? RETURNING mode, user_id, verifier, nonce, (strftime('%s','now') - strftime('%s', created_at)) AS age`)
    .bind(input.state, p)
    .first<{ mode: Mode; user_id: string | null; verifier: string; nonce: string; age: number }>();
  if (!row) return { kind: "error", mode: null, code: "state" };
  const mode = row.mode;
  if (row.age > STATE_TTL_SEC) return { kind: "error", mode, code: "expired" };
  if (input.providerError || !input.code) return { kind: "error", mode, code: "provider" };
  // A link that started as user A must not finish in a browser signed in as user B.
  if (mode === "link" && input.sessionUserId && input.sessionUserId !== row.user_id) return { kind: "error", mode, code: "session_mismatch" };

  // 2. Exchange the code and verify the ID token.
  let claims: IdClaims;
  try {
    const d = DEFS[p];
    const body = new URLSearchParams({ grant_type: "authorization_code", code: input.code, redirect_uri: redirectUri(input.origin, p), client_id: cfg.clientId, client_secret: await cfg.clientSecret() });
    if (d.pkce) body.set("code_verifier", row.verifier);
    const tr = await fetchImpl(d.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body });
    if (!tr.ok) return { kind: "error", mode, code: "token" };
    const tok = (await tr.json()) as { id_token?: string };
    if (!tok.id_token) return { kind: "error", mode, code: "token" };
    const jr = await fetchImpl(d.jwksUrl, { headers: { accept: "application/json" } });
    if (!jr.ok) return { kind: "error", mode, code: "token" };
    claims = await verifyIdToken(tok.id_token, { jwks: (await jr.json()) as Jwks, issuers: d.issuers, audience: cfg.clientId, nonce: row.nonce });
  } catch {
    return { kind: "error", mode, code: "token" };
  }

  const email = typeof claims.email === "string" ? claims.email.slice(0, 254) : null;
  const isPrivate = claims.is_private_email === true || claims.is_private_email === "true" || (email?.endsWith("@privaterelay.appleid.com") ?? false);
  const existing = await db.prepare(`SELECT id, user_id FROM auth_identities WHERE provider = ? AND subject = ?`).bind(p, claims.sub).first<{ id: string; user_id: string }>();

  // 3a. Link to the signed-in account that started the flow.
  if (mode === "link") {
    if (existing && existing.user_id !== row.user_id) return { kind: "error", mode, code: "linked_elsewhere" };
    if (!existing) {
      // One identity per provider per account: replace a previous link of the same provider by this account only.
      await db.batch([
        db.prepare(`DELETE FROM auth_identities WHERE user_id = ? AND provider = ?`).bind(row.user_id, p),
        db.prepare(`INSERT INTO auth_identities (id, user_id, provider, subject, email, email_is_private) VALUES (?, ?, ?, ?, ?, ?)`).bind(newId("aid"), row.user_id, p, claims.sub, email, isPrivate ? 1 : 0),
      ]);
    }
    return { kind: "linked", provider: p };
  }

  // 3b. Sign in — only an identity that was linked before. Never create, never match by e-mail.
  if (!existing) return { kind: "error", mode, code: "not_linked" };
  await db.prepare(`UPDATE auth_identities SET last_login_at = datetime('now') WHERE id = ?`).bind(existing.id).run();
  return { kind: "login", provider: p, ticket: await issueTicket(db, existing.user_id, p) };
}

// ───────────────────────── tickets (callback → NextAuth session)
export async function issueTicket(db: D1Database, userId: string, p: Provider): Promise<string> {
  const ticket = randomToken();
  await db.prepare(`DELETE FROM oauth_tickets WHERE created_at < datetime('now', '-1 hour')`).run();
  await db.prepare(`INSERT INTO oauth_tickets (ticket_hash, user_id, provider) VALUES (?, ?, ?)`).bind(await sha256b64url(ticket), userId, p).run();
  return ticket;
}

/** Single use, 2 minutes. Returns the user id or null. */
export async function consumeTicket(db: D1Database, ticket: string): Promise<string | null> {
  if (!ticket || ticket.length > 100) return null;
  const row = await db
    .prepare(
      `UPDATE oauth_tickets SET used_at = datetime('now')
       WHERE ticket_hash = ? AND used_at IS NULL AND created_at >= datetime('now', '-${TICKET_TTL_SEC} seconds')
       RETURNING user_id`
    )
    .bind(await sha256b64url(ticket))
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}

// ───────────────────────── settings
export interface LinkedIdentity { id: string; provider: Provider; email: string | null; email_is_private: number; created_at: string; last_login_at: string | null }

export async function listIdentities(db: D1Database, userId: string): Promise<LinkedIdentity[]> {
  const { results } = await db.prepare(`SELECT id, provider, email, email_is_private, created_at, last_login_at FROM auth_identities WHERE user_id = ? ORDER BY created_at`).bind(userId).all<LinkedIdentity>();
  return results ?? [];
}

/** Refuses to remove the last way into the account. */
export async function unlinkIdentity(db: D1Database, userId: string, id: string): Promise<"ok" | "not_found" | "last_method"> {
  const u = await db.prepare(`SELECT password_hash FROM users WHERE id = ?`).bind(userId).first<{ password_hash: string | null }>();
  const ids = await listIdentities(db, userId);
  if (!ids.some((x) => x.id === id)) return "not_found";
  const hasPassword = !!u?.password_hash && u.password_hash.length > 10;
  if (!hasPassword && ids.length <= 1) return "last_method";
  await db.prepare(`DELETE FROM auth_identities WHERE id = ? AND user_id = ?`).bind(id, userId).run();
  return "ok";
}
