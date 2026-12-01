import { describe, expect, it } from "vitest";
import { createECDH, createPublicKey, createDecipheriv, verify, hkdfSync } from "node:crypto";
import { b64urlDecode, b64urlEncode, encryptPayload, vapidAuthHeader } from "@/lib/push/webpush";

// Independent RFC 8291 decryption with Node's crypto (not WebCrypto) to verify our encryption.
function decrypt(body: Uint8Array, ua: ReturnType<typeof createECDH>, auth: Buffer) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPub = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const secret = ua.computeSecret(asPub);
  const ikm = Buffer.from(hkdfSync("sha256", secret, auth, Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPub]), 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(Buffer.from(ct.subarray(ct.length - 16)));
  const plain = Buffer.concat([d.update(Buffer.from(ct.subarray(0, ct.length - 16))), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, -1).toString("utf8");
}

describe("web push", () => {
  it("encrypts a Hebrew payload the browser can decrypt (RFC 8291)", async () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
    const msg = JSON.stringify({ title: "נשארו לך 45 גרם חלבון", body: "בדיקה", url: "/" });
    const body = await encryptPayload(new TextEncoder().encode(msg), b64urlEncode(ua.getPublicKey()), b64urlEncode(auth));
    expect(decrypt(body, ua, auth)).toBe(msg);
  });
  it("signs a valid ES256 VAPID JWT for the push service origin", async () => {
    const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
    const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const hdr = await vapidAuthHeader("https://web.push.apple.com/abc", { publicKey: b64urlEncode(pub), privateKey: jwk.d!, subject: "mailto:a@b.c" });
    const [, t] = hdr.match(/^vapid t=([^,]+), k=/)!;
    const [h, c, s] = t.split(".");
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(b64urlDecode(s)))).toBe(true);
    expect(JSON.parse(Buffer.from(b64urlDecode(c)).toString()).aud).toBe("https://web.push.apple.com");
  });
});
