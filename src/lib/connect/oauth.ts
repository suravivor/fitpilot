// OAuth 2.1 for the MCP endpoint (connection phase 2, migration 0022).
// - Public clients only (no secret), dynamic client registration (RFC 7591), authorization code + PKCE S256 only.
// - redirect_uri must match a registered one exactly; https only (http only for localhost).
// - The signed-in user approves on FitPilot's own consent screen (same-origin POST); codes live 10 minutes, single use
//   (one atomic UPDATE), stored as a hash.
// - The token is an ordinary assistant key from createToken(..., "oauth"): the minimal default scopes, the same
//   disconnect, the same audit. No refresh tokens: when the key expires (90 days) the client signs in again.
import { newId } from "@/lib/ids";
import { b64url, sha256Hex } from "./crypto";
import { createToken } from "./tokens";
import { DEFAULT_TOKEN_DAYS } from "./config";
import { PAIRING_DEFAULT_SCOPES, parseScopes, type Scope } from "./scopes";
import { auditStatement } from "./audit";

export const CODE_TTL_MINUTES = 10;

export function validRedirect(uri: unknown): uri is string {
  if (typeof uri !== "string" || uri.length > 500) return false;
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

export interface OAuthClient {
  id: string;
  name: string;
  redirectUris: string[];
}

export async function registerClient(db: D1Database, body: unknown, now = new Date()): Promise<{ ok: true; client: OAuthClient } | { ok: false; error: "invalid_redirect_uri" | "invalid_client_metadata" }> {
  const b = (body ?? {}) as { client_name?: unknown; redirect_uris?: unknown; token_endpoint_auth_method?: unknown; grant_types?: unknown };
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
  if (uris.length < 1 || uris.length > 5) return { ok: false, error: "invalid_redirect_uri" };
  if (!uris.every(validRedirect)) return { ok: false, error: "invalid_redirect_uri" };
  if (b.token_endpoint_auth_method != null && b.token_endpoint_auth_method !== "none") return { ok: false, error: "invalid_client_metadata" };
  const name = (typeof b.client_name === "string" ? b.client_name : "MCP client").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) || "MCP client";
  const id = newId("ocl");
  await db.prepare(`INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)`).bind(id, name, JSON.stringify(uris), now.toISOString()).run();
  return { ok: true, client: { id, name, redirectUris: uris as string[] } };
}

export async function getClient(db: D1Database, id: string): Promise<OAuthClient | null> {
  const r = await db.prepare(`SELECT id, name, redirect_uris FROM oauth_clients WHERE id = ?`).bind(id).first<{ id: string; name: string; redirect_uris: string }>();
  return r ? { id: r.id, name: r.name, redirectUris: JSON.parse(r.redirect_uris) } : null;
}

export interface AuthorizeRequest {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string | null;
  responseType: string;
}

/** Checks an authorize request. Errors that must NOT redirect (unknown client / redirect) are separated out. */
export async function checkAuthorize(db: D1Database, r: AuthorizeRequest): Promise<{ ok: true; client: OAuthClient } | { ok: false; error: string; redirect: boolean }> {
  const client = r.clientId ? await getClient(db, r.clientId) : null;
  if (!client) return { ok: false, error: "invalid_client", redirect: false };
  if (!client.redirectUris.includes(r.redirectUri)) return { ok: false, error: "invalid_redirect_uri", redirect: false };
  if (r.responseType !== "code") return { ok: false, error: "unsupported_response_type", redirect: true };
  if (r.codeChallengeMethod !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(r.codeChallenge)) return { ok: false, error: "invalid_request", redirect: true };
  return { ok: true, client };
}

export function withParams(uri: string, params: Record<string, string | null>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u.toString();
}

/** The user approved on the consent screen: a one-time code bound to client, redirect, PKCE challenge and user. */
export async function issueCode(db: D1Database, userId: string, r: AuthorizeRequest, now = new Date()): Promise<string> {
  const code = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await db
    .prepare(`INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, scopes, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(await sha256Hex(`oauth-code:${code}`), r.clientId, userId, r.redirectUri, r.codeChallenge, JSON.stringify(PAIRING_DEFAULT_SCOPES), new Date(now.getTime() + CODE_TTL_MINUTES * 60_000).toISOString(), now.toISOString())
    .run();
  return code;
}

async function s256(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

export type TokenResult =
  | { ok: true; accessToken: string; expiresIn: number; scopes: Scope[]; tokenId: string }
  | { ok: false; error: "invalid_grant" | "invalid_request" | "unsupported_grant_type" | "invalid_client"; status: number };

/** POST /token, grant_type=authorization_code. The claim is one atomic UPDATE, so a code works exactly once. */
export async function exchangeCode(db: D1Database, form: URLSearchParams, now = new Date()): Promise<TokenResult> {
  if (form.get("grant_type") !== "authorization_code") return { ok: false, error: "unsupported_grant_type", status: 400 };
  const code = form.get("code");
  const verifier = form.get("code_verifier");
  const clientId = form.get("client_id");
  const redirectUri = form.get("redirect_uri");
  if (!code || !verifier || !clientId || !redirectUri || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return { ok: false, error: "invalid_request", status: 400 };
  const client = await getClient(db, clientId);
  if (!client) return { ok: false, error: "invalid_client", status: 401 };
  const claimed = await db
    .prepare(
      `UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ? AND client_id = ? AND redirect_uri = ?
       RETURNING user_id, code_challenge, scopes`
    )
    .bind(now.toISOString(), await sha256Hex(`oauth-code:${code}`), now.toISOString(), clientId, redirectUri)
    .first<{ user_id: string; code_challenge: string; scopes: string }>();
  if (!claimed) return { ok: false, error: "invalid_grant", status: 400 };
  if ((await s256(verifier)) !== claimed.code_challenge) return { ok: false, error: "invalid_grant", status: 400 };
  const scopes = parseScopes(claimed.scopes);
  const t = await createToken(db, claimed.user_id, client.name, scopes, DEFAULT_TOKEN_DAYS, now, "oauth");
  if (!t.ok) return { ok: false, error: "invalid_grant", status: 400 };
  await db.batch([
    db.prepare(`UPDATE oauth_codes SET token_id = ? WHERE code_hash = ?`).bind(t.id, await sha256Hex(`oauth-code:${code}`)),
    auditStatement(db, { userId: claimed.user_id, tokenId: t.id, tokenName: client.name, tool: "oauth_token", kind: "token", status: "ok" }),
  ]);
  return { ok: true, accessToken: t.token, expiresIn: Math.round((Date.parse(t.expiresAt) - now.getTime()) / 1000), scopes, tokenId: t.id };
}

export function authServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: PAIRING_DEFAULT_SCOPES,
  };
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/api/mcp`,
    authorization_servers: [origin],
    scopes_supported: PAIRING_DEFAULT_SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "FitPilot",
  };
}
