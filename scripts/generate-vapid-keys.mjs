// Generates a VAPID key pair for Web Push (no external service).
//   node scripts/generate-vapid-keys.mjs
// Put VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY into the Pages project
// (Settings → Variables and Secrets, as *secrets*), then redeploy.
import { webcrypto as crypto } from "node:crypto";

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = await crypto.subtle.exportKey("raw", kp.publicKey);
const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
console.log(`VAPID_PUBLIC_KEY=${b64url(pub)}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
console.log(`CRON_SECRET=${b64url(crypto.getRandomValues(new Uint8Array(24)))}`);
