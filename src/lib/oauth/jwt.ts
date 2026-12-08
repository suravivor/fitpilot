// Minimal, dependency-free JWT helpers for OpenID Connect on the edge (WebCrypto only).
//  • verifyIdToken: RS256 ID tokens from Google and Apple, checked against the provider's JWKS:
//    signature, issuer, audience, expiry (with 2 min leeway), nonce. Anything else → rejected.
//  • signEs256: the short-lived client secret Apple requires, signed with the .p8 key.

export function b64urlDecode(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
export function b64urlEncode(bytes: Uint8Array | string): string {
  const u = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let s = "";
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export interface IdClaims {
  iss: string;
  aud: string | string[];
  sub: string;
  exp: number;
  iat?: number;
  nonce?: string;
  email?: string;
  email_verified?: boolean | string;
  is_private_email?: boolean | string;
  /** When the user last actively signed in at the provider (seconds). */
  auth_time?: number | string;
}

export type Jwks = { keys: Array<JsonWebKey & { kid?: string; alg?: string }> };

export class IdTokenError extends Error {}

export async function verifyIdToken(
  token: string,
  opts: { jwks: Jwks; issuers: string[]; audience: string; nonce: string; nowSec?: number }
): Promise<IdClaims> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new IdTokenError("malformed");
  let header: { alg?: string; kid?: string };
  let claims: IdClaims;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    throw new IdTokenError("malformed");
  }
  if (header.alg !== "RS256") throw new IdTokenError("alg"); // never "none", never HS*
  const jwk = opts.jwks.keys.find((k) => k.kid === header.kid && (k.kty === "RSA"));
  if (!jwk) throw new IdTokenError("unknown_key");
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecode(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new IdTokenError("signature");
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (!opts.issuers.includes(claims.iss)) throw new IdTokenError("issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(opts.audience)) throw new IdTokenError("audience");
  if (typeof claims.exp !== "number" || claims.exp + 120 < now) throw new IdTokenError("expired");
  if (typeof claims.iat === "number" && claims.iat - 120 > now) throw new IdTokenError("not_yet_valid");
  if (!claims.nonce || claims.nonce !== opts.nonce) throw new IdTokenError("nonce");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) throw new IdTokenError("subject");
  return claims;
}

/** ES256 JWT (raw r||s signature, as JWS requires — exactly what WebCrypto ECDSA returns). */
export async function signEs256(header: Record<string, unknown>, payload: Record<string, unknown>, pkcs8Pem: string): Promise<string> {
  const pem = pkcs8Pem.replace(/\\n/g, "\n").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const key = await crypto.subtle.importKey("pkcs8", b64urlDecode(pem.replace(/\+/g, "-").replace(/\//g, "_")), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const input = `${b64urlEncode(JSON.stringify({ ...header, alg: "ES256", typ: "JWT" }))}.${b64urlEncode(JSON.stringify(payload))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(input)));
  return `${input}.${b64urlEncode(sig)}`;
}

export function randomToken(bytes = 32): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256b64url(s: string): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
}
