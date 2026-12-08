// Sign in / sign up with Google, and Google / Apple as an extra way into an existing FitPilot account.
//
// Rules (security):
//  • New accounts (Google only — "המשך עם Google"): created only for an identity that is not linked yet, whose
//    e-mail Google reports as verified, and whose e-mail does not belong to any FitPilot account. Such an account
//    has no password (password_hash = '' never verifies). The provider "sub" is the identity, never the e-mail.
//  • E-mail collision → nothing is created and nothing is linked. The user sees ONE fixed message for every
//    refusal (unverified, missing or taken e-mail), so the page never reveals whether an address is registered.
//  • Creation is one D1 batch (users + user_profiles + auth_identities): all or nothing. UNIQUE(provider, subject)
//    and UNIQUE(users.email) settle a double click / two tabs: the loser signs in to the winner's account.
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
export type Mode = "link" | "login" | "signup" | "reauth";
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
  /** May create a new FitPilot account for an unknown identity. */
  signup: boolean;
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
    signup: true,
  },
  apple: {
    authUrl: "https://appleid.apple.com/auth/authorize",
    tokenUrl: "https://appleid.apple.com/auth/token",
    jwksUrl: "https://appleid.apple.com/auth/keys",
    issuers: ["https://appleid.apple.com"],
    scope: "email", // Apple requires response_mode=form_post when any scope is requested
    pkce: false,
    formPost: true,
    signup: false, // Apple: link-only (private relay addresses, and no Apple keys configured)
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

export const canSignup = (p: Provider) => DEFS[p].signup;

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
  if ((mode === "link" || mode === "reauth") && !userId) throw new Error(`${mode} requires a signed-in user`);
  const state = randomToken();
  const verifier = randomToken(48);
  const nonce = randomToken();
  await db.prepare(`DELETE FROM oauth_states WHERE created_at < datetime('now', '-1 hour')`).run();
  await db
    .prepare(`INSERT INTO oauth_states (state, provider, mode, user_id, verifier, nonce) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(state, p, mode, mode === "link" || mode === "reauth" ? userId : null, verifier, nonce)
    .run();
  const d = DEFS[p];
  const q = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: redirectUri(origin, p), response_type: "code", scope: d.scope, state, nonce });
  if (d.pkce) { q.set("code_challenge", await sha256b64url(verifier)); q.set("code_challenge_method", "S256"); }
  if (d.formPost) q.set("response_mode", "form_post");
  if (p === "google") q.set("prompt", "select_account");
  // Re-verification before deleting an account: ask Google for the auth_time claim (time of the user's last
  // sign-in to the Google Account in this browser). Google only sends it when the project is "In production",
  // "Verified" and has "Session age claims" enabled. Google does NOT support forcing a re-authentication, so
  // the server accepts the result only if auth_time is present and recent (see handleCallback).
  if (mode === "reauth") q.set("claims", JSON.stringify({ id_token: { auth_time: { essential: true } } }));
  return { url: `${d.authUrl}?${q}`, state };
}

// ───────────────────────── callback
export type CallbackResult =
  | { kind: "linked"; provider: Provider }
  | { kind: "login"; provider: Provider; ticket: string; created: boolean }
  | { kind: "reauth"; provider: Provider; ticket: string }
  | { kind: "reauth_checked"; provider: Provider }
  | { kind: "error"; mode: Mode | null; code: "state" | "expired" | "provider" | "token" | "not_linked" | "signup_unavailable" | "linked_elsewhere" | "session_mismatch" | "reauth_mismatch" | "reauth_stale" | "reauth_no_auth_time" | "reauth_unsupported" | "identity_locked" };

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
  // Re-verification must finish in the same signed-in session that asked for it.
  if (mode === "reauth" && (!input.sessionUserId || input.sessionUserId !== row.user_id)) return { kind: "error", mode, code: "session_mismatch" };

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

  // 3r. Re-verification (before deleting an account without a password): the Google identity must be one that is
  // linked to THIS account. If Google reports when the user signed in (auth_time), it must be recent (10 min).
  if (mode === "reauth") {
    // Only Google offers auth_time; choosing an account alone never counts as re-verification.
    if (p !== "google") return { kind: "error", mode, code: "reauth_unsupported" };
    // The VERIFIED token's sub must be the Google identity linked to THIS account.
    if (!existing || existing.user_id !== row.user_id) return { kind: "error", mode, code: "reauth_mismatch" };
    const fresh = authTimeFresh(claims.auth_time);
    if (fresh !== "ok") return { kind: "error", mode, code: fresh === "missing" ? "reauth_no_auth_time" : "reauth_stale" };
    if (!reauthDeleteEnabled()) return { kind: "reauth_checked", provider: p }; // check only: no ticket
    return { kind: "reauth", provider: p, ticket: await issueTicket(db, row.user_id!, p, "reauth") };
  }

  // 3a. Link to the signed-in account that started the flow.
  if (mode === "link") {
    if (existing && existing.user_id !== row.user_id) return { kind: "error", mode, code: "linked_elsewhere" };
    if (!existing) {
      // An account WITHOUT a password is its Google identity: a session alone must never swap it for another
      // Google account (that would hand the account — and its deletion — to whoever holds the session).
      const owner = await db.prepare(`SELECT password_hash FROM users WHERE id = ?`).bind(row.user_id).first<{ password_hash: string | null }>();
      const passwordless = !owner?.password_hash || owner.password_hash.length <= 10;
      const sameProvider = await db.prepare(`SELECT 1 AS x FROM auth_identities WHERE user_id = ? AND provider = ?`).bind(row.user_id, p).first();
      if (passwordless && sameProvider) return { kind: "error", mode, code: "identity_locked" };
      // One identity per provider per account: replace a previous link of the same provider by this account only.
      await db.batch([
        db.prepare(`DELETE FROM auth_identities WHERE user_id = ? AND provider = ?`).bind(row.user_id, p),
        db.prepare(`INSERT INTO auth_identities (id, user_id, provider, subject, email, email_is_private) VALUES (?, ?, ?, ?, ?, ?)`).bind(newId("aid"), row.user_id, p, claims.sub, email, isPrivate ? 1 : 0),
      ]);
    }
    return { kind: "linked", provider: p };
  }

  // 3b. Sign in with an identity that was linked (or created) before. Never matched by e-mail.
  if (existing) {
    await db.prepare(`UPDATE auth_identities SET last_login_at = datetime('now') WHERE id = ?`).bind(existing.id).run();
    return { kind: "login", provider: p, ticket: await issueTicket(db, existing.user_id, p), created: false };
  }
  // 3c. Unknown identity: Apple stays link-only; Google may open a new account.
  if (!DEFS[p].signup) return { kind: "error", mode, code: "not_linked" };
  const made = await createFromIdentity(db, p, claims, email, isPrivate);
  if (!made) return { kind: "error", mode, code: "signup_unavailable" };
  return { kind: "login", provider: p, ticket: await issueTicket(db, made.userId, p), created: made.created };
}

/** Exported for tests. Returns null when no account may be opened (one reason for the caller: never disclosed). */
export async function createFromIdentity(
  db: D1Database,
  p: Provider,
  claims: IdClaims,
  email: string | null,
  isPrivate: boolean
): Promise<{ userId: string; created: boolean } | null> {
  const verified = claims.email_verified === true || claims.email_verified === "true";
  const norm = email?.toLowerCase().trim() ?? "";
  if (!verified || !norm || !norm.includes("@") || isPrivate) return null;
  // Taken address → refuse. No link, no hint (the caller shows the same text as for every other refusal).
  const taken = await db.prepare(`SELECT 1 AS x FROM users WHERE lower(email) = ?`).bind(norm).first();
  if (taken) return null;
  const userId = newId("usr");
  try {
    await db.batch([
      db.prepare(`INSERT INTO users (id, email, password_hash, locale) VALUES (?, ?, '', 'he')`).bind(userId, norm),
      db.prepare(`INSERT INTO user_profiles (user_id) VALUES (?)`).bind(userId),
      db.prepare(`INSERT INTO auth_identities (id, user_id, provider, subject, email, email_is_private, last_login_at) VALUES (?, ?, ?, ?, ?, 0, datetime('now'))`).bind(newId("aid"), userId, p, claims.sub, norm),
    ]);
    return { userId, created: true };
  } catch {
    // Lost a race: the same identity was created a moment ago (double click / two tabs) → sign in to it.
    const again = await db.prepare(`SELECT user_id FROM auth_identities WHERE provider = ? AND subject = ?`).bind(p, claims.sub).first<{ user_id: string }>();
    return again ? { userId: again.user_id, created: false } : null;
  }
}

// ───────────────────────── tickets (callback → NextAuth session)
/**
 * One-time tickets. purpose "login" (provider = 'google' | 'apple') becomes a session; purpose "reauth"
 * (provider = 'google:reauth') only authorises deleting that same account. Neither can be used as the other.
 */
export async function issueTicket(db: D1Database, userId: string, p: Provider, purpose: "login" | "reauth" = "login"): Promise<string> {
  const ticket = randomToken();
  await db.prepare(`DELETE FROM oauth_tickets WHERE created_at < datetime('now', '-1 hour')`).run();
  await db.prepare(`INSERT INTO oauth_tickets (ticket_hash, user_id, provider) VALUES (?, ?, ?)`).bind(await sha256b64url(ticket), userId, purpose === "reauth" ? `${p}:reauth` : p).run();
  return ticket;
}

export const REAUTH_MAX_AGE_SEC = 600;

/**
 * Deleting an account WITHOUT a password via Google re-verification is OFF unless GOOGLE_REAUTH_DELETE = "on".
 * Turn it on only after the Google project is In production + Verified with "Session age claims" enabled, and a
 * real check (Settings → delete → verify) reported a valid auth_time. While off, the same flow runs as a CHECK:
 * it verifies everything and reports whether auth_time arrived, but never issues a deletion ticket.
 */
export function reauthDeleteEnabled(env: (k: string) => string | undefined = (k) => getVar(k as never)): boolean {
  return env("GOOGLE_REAUTH_DELETE") === "on";
}

/**
 * auth_time from a verified ID token: an integer (seconds), not in the future (60 s clock tolerance) and at most
 * REAUTH_MAX_AGE_SEC old. Missing / not a number / stale / future → refused. Fails closed.
 */
export function authTimeFresh(v: unknown, nowSec = Math.floor(Date.now() / 1000)): "ok" | "missing" | "invalid" | "stale" {
  if (v === undefined || v === null) return "missing";
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) return "invalid";
  if (v > nowSec + 60) return "invalid";
  if (nowSec - v > REAUTH_MAX_AGE_SEC) return "stale";
  return "ok";
}

/** A re-verification ticket of this user: single use, 10 minutes. */
export async function consumeReauthTicket(db: D1Database, userId: string, ticket: string): Promise<boolean> {
  if (!ticket || ticket.length > 100) return false;
  const row = await db
    .prepare(
      `UPDATE oauth_tickets SET used_at = datetime('now')
       WHERE ticket_hash = ? AND user_id = ? AND provider LIKE '%:reauth' AND used_at IS NULL AND created_at >= datetime('now', '-${REAUTH_MAX_AGE_SEC} seconds')
       RETURNING user_id`
    )
    .bind(await sha256b64url(ticket), userId)
    .first<{ user_id: string }>();
  return !!row;
}

/** Single use, 2 minutes. Returns the user id or null. */
export async function consumeTicket(db: D1Database, ticket: string): Promise<string | null> {
  if (!ticket || ticket.length > 100) return null;
  const row = await db
    .prepare(
      `UPDATE oauth_tickets SET used_at = datetime('now')
       WHERE ticket_hash = ? AND provider IN ('google','apple') AND used_at IS NULL AND created_at >= datetime('now', '-${TICKET_TTL_SEC} seconds')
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
  // Without a password the Google identity is the account itself: it cannot be removed (and then replaced).
  if (!hasPassword && ids.find((x) => x.id === id)?.provider === "google") return "last_method";
  await db.prepare(`DELETE FROM auth_identities WHERE id = ? AND user_id = ?`).bind(id, userId).run();
  return "ok";
}
