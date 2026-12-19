// Web Push for the edge runtime, using only WebCrypto:
//  - VAPID (RFC 8292): an ES256 JWT proves the push comes from this app.
//  - Message encryption (RFC 8291, "aes128gcm"): the payload is readable
//    only by the subscribed browser.
// No third-party push service or paid provider is involved: the request
// goes straight to the browser vendor's push endpoint.

const enc = new TextEncoder();

export function b64urlEncode(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface VapidKeys {
  publicKey: string; // base64url, 65-byte uncompressed P-256 point
  privateKey: string; // base64url, 32-byte scalar
  subject: string; // mailto: or https:
}

async function importVapidPrivateKey(keys: VapidKeys): Promise<CryptoKey> {
  const pub = b64urlDecode(keys.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY must be an uncompressed P-256 point");
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: b64urlEncode(pub.slice(1, 33)),
    y: b64urlEncode(pub.slice(33, 65)),
    d: keys.privateKey,
    ext: true,
  };
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/**
 * True only when VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are one matching P-256 pair: sign with the private key,
 * verify with the public key. A mismatched pair "looks configured" but every push service rejects it (403).
 */
export async function vapidPairValid(keys: VapidKeys): Promise<boolean> {
  try {
    const priv = await importVapidPrivateKey(keys);
    const pub = await crypto.subtle.importKey("raw", b64urlDecode(keys.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const data = new TextEncoder().encode("fitpilot-vapid-self-check");
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, data);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, sig, data);
  } catch {
    return false;
  }
}

export async function vapidAuthHeader(endpoint: string, keys: VapidKeys, expSeconds = 12 * 3600): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(
    enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + expSeconds, sub: keys.subject }))
  );
  const unsigned = `${header}.${claims}`;
  const key = await importVapidPrivateKey(keys);
  // WebCrypto returns the raw r||s (P1363) signature JWS ES256 expects.
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64urlEncode(sig)}, k=${keys.publicKey}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

/** RFC 8291 aes128gcm encryption of one record. */
export async function encryptPayload(
  payload: Uint8Array,
  p256dhB64: string,
  authB64: string,
  // test hooks (deterministic vectors); normally generated fresh
  overrides?: { salt?: Uint8Array; asKeyPair?: CryptoKeyPair }
): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(p256dhB64);
  const authSecret = b64urlDecode(authB64);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("INVALID_SUBSCRIPTION_KEYS");

  const asKeys =
    overrides?.asKeyPair ??
    ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as EcdhKeyDeriveParams, asKeys.privateKey, 256)
  );

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const salt = overrides?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const plaintext = concat(payload, new Uint8Array([2])); // 0x02 = last record, no padding
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const header = concat(salt, rs, new Uint8Array([asPublic.length]), asPublic);
  return concat(header, ciphertext);
}

export interface PushTarget {
  endpoint: string;
  p256dh: string | null;
  auth: string | null;
}

export interface PushResult {
  ok: boolean;
  status: number;
  gone: boolean; // subscription expired/unsubscribed → delete it
  error?: string;
}

export async function sendPush(
  target: PushTarget,
  message: { title: string; body: string; url: string; tag?: string; nid?: string; eid?: string },
  keys: VapidKeys,
  ttlSeconds = 6 * 3600
): Promise<PushResult> {
  try {
    if (!/^https:\/\//.test(target.endpoint)) return { ok: false, status: 0, gone: true, error: "BAD_ENDPOINT" };
    const headers: Record<string, string> = {
      Authorization: await vapidAuthHeader(target.endpoint, keys),
      TTL: String(ttlSeconds),
      Urgency: "normal",
    };
    let body: Uint8Array | undefined;
    if (target.p256dh && target.auth) {
      body = await encryptPayload(enc.encode(JSON.stringify(message)), target.p256dh, target.auth);
      headers["Content-Encoding"] = "aes128gcm";
      headers["Content-Type"] = "application/octet-stream";
    }
    const res = await fetch(target.endpoint, { method: "POST", headers, body });
    if (res.status === 404 || res.status === 410) return { ok: false, status: res.status, gone: true };
    if (!res.ok) return { ok: false, status: res.status, gone: false, error: (await res.text().catch(() => "")).slice(0, 200) };
    return { ok: true, status: res.status, gone: false };
  } catch (e) {
    return { ok: false, status: 0, gone: false, error: String(e).slice(0, 200) };
  }
}
