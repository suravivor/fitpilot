// Bearer probe: proves that an assistant can send `Authorization: Bearer` from
// its secret store. Global, temporary (CONNECT_PROBE_SHA256 + CONNECT_PROBE_EXPIRES),
// no database, no personal data. NOT a substitute for personal assistant keys.
import { sha256Hex, timingSafeEqualHex } from "./crypto";

export type ProbeResult = { ok: true; expiresAt: string } | { ok: false };

export function bearerFrom(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer ([A-Za-z0-9_\-.~+/=]{20,512})$/.exec(header.trim());
  return m ? m[1] : null;
}

export async function verifyProbe(
  authHeader: string | null | undefined,
  expectedSha256: string | undefined,
  expiresRaw: string | undefined,
  now = new Date()
): Promise<ProbeResult> {
  if (!expectedSha256 || !/^[0-9a-f]{64}$/i.test(expectedSha256) || !expiresRaw) return { ok: false };
  const expires = new Date(expiresRaw);
  if (Number.isNaN(expires.getTime()) || expires.getTime() <= now.getTime()) return { ok: false };
  const token = bearerFrom(authHeader);
  if (!token) return { ok: false };
  const actual = await sha256Hex(token);
  if (!timingSafeEqualHex(actual, expectedSha256.toLowerCase())) return { ok: false };
  return { ok: true, expiresAt: expires.toISOString() };
}
