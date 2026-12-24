// One-time connection codes — pure helpers, safe in the browser (QR landing) and on the server.
/** No 0/O, 1/I/L: a code read aloud or typed from a screen is not misread. 31 symbols × 8 ≈ 39.6 bits. */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 8;

/** Uniform random code (rejection sampling, no modulo bias), shown as XXXX-XXXX. */
export function newPairingCode(): string {
  const out: string[] = [];
  const limit = 256 - (256 % CODE_ALPHABET.length); // 248
  while (out.length < CODE_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < limit && out.length < CODE_LENGTH) out.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
    }
  }
  return `${out.slice(0, 4).join("")}-${out.slice(4).join("")}`;
}

/** "k7m4 qx9p", "K7M4-QX9P" → "K7M4QX9P"; anything that is not a well-formed code → null. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== CODE_LENGTH) return null;
  for (const c of s) if (!CODE_ALPHABET.includes(c)) return null;
  return s;
}

