// Password hashing with WebCrypto PBKDF2-SHA256 + secret pepper.
//
// TEMPORARY COMPROMISE (see docs/FREE_PLAN.md):
// FitPilot runs on Cloudflare Workers Free, where every request gets 10 ms
// of CPU. bcrypt (cost 10) takes ~90 ms, and Workers caps PBKDF2 at 100,000
// iterations anyway. We use 50,000 iterations — below the OWASP 2023
// recommendation of 600,000 for PBKDF2-SHA256 — and offset part of that gap
// with a pepper: an HMAC key kept as a Cloudflare secret, never in the DB.
// A leaked database alone is therefore not enough to start cracking.
// If the app moves to Workers Paid, raise PBKDF2_ITERATIONS (max 100,000 on
// Workers); existing hashes keep verifying because the count is stored.
//
// Stored format:  pbkdf2_sha256$<iterations>$<salt b64>$<hash b64>$p1
//                 ("p1" = pepper version, for a future rotation)

export const PBKDF2_ITERATIONS = 50_000;
/** Never accept or produce fewer iterations than this without an explicit decision. */
export const MIN_ITERATIONS = 50_000;
/** Workers' hard cap for PBKDF2. */
export const MAX_ITERATIONS = 100_000;
const SCHEME = "pbkdf2_sha256";
const PEPPER_VERSION = "p1";
const SALT_BYTES = 16;
const HASH_BYTES = 32;
export const MIN_PEPPER_LENGTH = 32;

export class PepperMissingError extends Error {
  constructor() {
    super("PASSWORD_PEPPER secret is missing or shorter than 32 characters");
    this.name = "PepperMissingError";
  }
}

const enc = new TextEncoder();

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function unb64(s: string): Uint8Array | null {
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Constant-time comparison of two byte arrays (length is not secret: always 32). */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function checkPepper(pepper: string | undefined): string {
  if (!pepper || pepper.length < MIN_PEPPER_LENGTH) throw new PepperMissingError();
  return pepper;
}

/** HMAC-SHA256(pepper, password): the pepper is mixed in before the slow step. */
async function pepperize(password: string, pepper: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(password.normalize("NFKC"))));
}

async function derive(password: string, pepper: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey("raw", await pepperize(password, pepper), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, material, HASH_BYTES * 8);
  return new Uint8Array(bits);
}

export async function hashPasswordWith(password: string, pepper: string | undefined, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const p = checkPepper(pepper);
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new Error(`PBKDF2 iterations must be between ${MIN_ITERATIONS} and ${MAX_ITERATIONS}`);
  }
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, p, salt, iterations);
  return `${SCHEME}$${iterations}$${b64(salt)}$${b64(hash)}$${PEPPER_VERSION}`;
}

export type VerifyResult = { ok: true } | { ok: false; reason: "mismatch" | "legacy_hash" | "malformed" };

export function isLegacyBcrypt(stored: string): boolean {
  return /^\$2[abxy]\$/.test(stored);
}

export async function verifyPasswordWith(password: string, stored: string, pepper: string | undefined): Promise<VerifyResult> {
  const p = checkPepper(pepper);
  // bcrypt hashes from FitPilot 1.x are not verified: it costs ~90 ms CPU,
  // 9x the Free-plan budget. Such accounts must be re-created.
  if (isLegacyBcrypt(stored)) return { ok: false, reason: "legacy_hash" };
  const parts = stored.split("$");
  if (parts.length !== 5 || parts[0] !== SCHEME || parts[4] !== PEPPER_VERSION) return { ok: false, reason: "malformed" };
  const iterations = Number(parts[1]);
  const salt = unb64(parts[2]);
  const expected = unb64(parts[3]);
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS || !salt || salt.length < SALT_BYTES || !expected || expected.length !== HASH_BYTES) {
    return { ok: false, reason: "malformed" };
  }
  const actual = await derive(password, p, salt, iterations);
  return constantTimeEqual(actual, expected) ? { ok: true } : { ok: false, reason: "mismatch" };
}

