// Google / Apple sign-in as an extra way into an EXISTING account (upgrade 7.12.2026).
// Real ID tokens are signed here with a generated RSA key and served through a fake JWKS, so the full
// verification path runs: signature, issuer, audience, expiry, nonce — and the account rules on a real D1.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
let mf: Miniflare;
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db }), getVar: () => undefined, runInBackground: async () => {} }));
const { handleCallback, startFlow, consumeTicket, unlinkIdentity, listIdentities, providerConfig } = await import("@/lib/oauth/flow");
const { b64urlEncode, verifyIdToken, signEs256, b64urlDecode } = await import("@/lib/oauth/jwt");

const ORIGIN = "https://fitpilot.pages.dev";
const cfg = { clientId: "client-123", clientSecret: async () => "secret" };
let rsa: CryptoKeyPair;
let jwks: { keys: Array<JsonWebKey & { kid?: string; alg?: string }> };

async function idToken(claims: Record<string, unknown>, key = rsa.privateKey, kid = "k1") {
  const h = b64urlEncode(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
  const p = b64urlEncode(JSON.stringify(claims));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${h}.${p}`)));
  return `${h}.${p}.${b64urlEncode(sig)}`;
}
const now = () => Math.floor(Date.now() / 1000);
/** A provider that answers the code exchange with this ID token (claims may reference the flow's nonce). */
function fakeProvider(make: (nonce: string) => Promise<string>, nonceOf: () => string) {
  return (async (url: string) => {
    if (String(url).includes("token")) return new Response(JSON.stringify({ id_token: await make(nonceOf()) }), { status: 200 });
    return new Response(JSON.stringify(jwks), { status: 200 });
  }) as unknown as typeof fetch;
}
async function nonceFor(state: string) {
  return (await db.prepare(`SELECT nonce FROM oauth_states WHERE state = ?`).bind(state).first<{ nonce: string }>())!.nonce;
}
/** Runs start + callback for one provider identity. */
async function flow(mode: "link" | "login" | "signup", userId: string | null, sub: string, extra: Record<string, unknown> = {}, opts: { sessionUserId?: string | null; cookie?: string | null } = {}) {
  const { state, url } = await startFlow(db, "google", mode, userId, ORIGIN, cfg);
  const nonce = await nonceFor(state);
  const f = fakeProvider(async (n) => idToken({ iss: "https://accounts.google.com", aud: cfg.clientId, sub, exp: now() + 600, iat: now(), nonce: n, email: "dana@example.com", email_verified: true, ...extra }), () => nonce);
  const r = await handleCallback(db, "google", { code: "c", state, cookieState: opts.cookie === undefined ? state : opts.cookie, sessionUserId: opts.sessionUserId ?? null, origin: ORIGIN }, cfg, f);
  return { r, url, state };
}

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const file of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, file), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  // u1 and u2 are existing password accounts. u3 has the SAME e-mail the provider reports — it must never be matched.
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('u1','u1@t','pbkdf2$hash-long-enough'), ('u2','u2@t','pbkdf2$hash-long-enough'), ('u3','dana@example.com','pbkdf2$hash-long-enough'), ('u4','u4@t','')`).run();
  await db.prepare(`INSERT INTO meals (id, user_id, logged_at, meal_slot, name) VALUES ('m1','u1', datetime('now'), 'lunch', 'ארוחה')`).run().catch(() => {});
  rsa = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  jwks = { keys: [{ ...(await crypto.subtle.exportKey("jwk", rsa.publicKey)), kid: "k1", alg: "RS256" }] };
}, 60_000);
afterAll(async () => { await mf?.dispose(); });

const count = async (sql: string) => (await db.prepare(sql).first<{ n: number }>())!.n;

describe("ID token verification", () => {
  it("accepts a valid token and rejects forged, foreign, expired or replayed ones", async () => {
    const base = { iss: "https://accounts.google.com", aud: "client-123", sub: "s", exp: now() + 60, nonce: "n1" };
    const ok = { jwks: jwks as never, issuers: ["https://accounts.google.com"], audience: "client-123", nonce: "n1" };
    await expect(verifyIdToken(await idToken(base), ok)).resolves.toMatchObject({ sub: "s" });
    const other = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    await expect(verifyIdToken(await idToken(base, other.privateKey), ok)).rejects.toThrow("signature");
    await expect(verifyIdToken(await idToken({ ...base, aud: "someone-else" }), ok)).rejects.toThrow("audience");
    await expect(verifyIdToken(await idToken({ ...base, iss: "https://evil.example" }), ok)).rejects.toThrow("issuer");
    await expect(verifyIdToken(await idToken({ ...base, exp: now() - 3600 }), ok)).rejects.toThrow("expired");
    await expect(verifyIdToken(await idToken({ ...base, nonce: "other" }), ok)).rejects.toThrow("nonce");
    const none = `${b64urlEncode(JSON.stringify({ alg: "none", kid: "k1" }))}.${b64urlEncode(JSON.stringify(base))}.`;
    await expect(verifyIdToken(none, ok)).rejects.toThrow("alg");
  });

  it("builds Apple's ES256 client secret that verifies with the matching public key", async () => {
    const ec = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", ec.privateKey));
    // A key generated in this test, wrapped in PEM at runtime (the header is split so secret scanners don't flag the source).
    const label = ["PRIVATE", "KEY"].join(" ");
    const pem = `-----BEGIN ${label}-----\n${Buffer.from(der).toString("base64")}\n-----END ${label}-----`;
    const jwt = await signEs256({ kid: "KEY1" }, { iss: "TEAM", sub: "com.example.web", aud: "https://appleid.apple.com" }, pem);
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(h)))).toMatchObject({ alg: "ES256", kid: "KEY1" });
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, ec.publicKey, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
  });

  it("a provider is off until all its settings exist", () => {
    expect(providerConfig("google", () => undefined)).toBeNull();
    expect(providerConfig("google", (k) => (k === "GOOGLE_CLIENT_ID" ? "x" : undefined))).toBeNull();
    expect(providerConfig("google", () => "x")).not.toBeNull();
    expect(providerConfig("apple", (k) => (k === "APPLE_PRIVATE_KEY" ? undefined : "x"))).toBeNull();
  });
});

describe("linking to an existing account", () => {
  it("links Google to the signed-in account — same user id, data untouched, no new user", async () => {
    const users = await count(`SELECT COUNT(*) AS n FROM users`);
    const { r, url } = await flow("link", "u1", "google-sub-1", {}, { sessionUserId: "u1" });
    expect(url).toContain("code_challenge_method=S256");
    expect(r).toEqual({ kind: "linked", provider: "google" });
    expect((await listIdentities(db, "u1")).map((i) => i.provider)).toEqual(["google"]);
    expect(await count(`SELECT COUNT(*) AS n FROM users`)).toBe(users);
  });

  it("signs in with the linked identity through a one-time ticket", async () => {
    const { r } = await flow("login", null, "google-sub-1");
    expect(r.kind).toBe("login");
    const ticket = (r as { ticket: string }).ticket;
    expect(await consumeTicket(db, ticket)).toBe("u1");
    expect(await consumeTicket(db, ticket)).toBeNull(); // single use
    expect(await consumeTicket(db, "made-up")).toBeNull();
  });

  it("an unknown identity with a taken e-mail creates nothing and is never matched by e-mail (u3 has the same address)", async () => {
    const users = await count(`SELECT COUNT(*) AS n FROM users`);
    const { r } = await flow("login", null, "google-sub-unknown");
    expect(r).toEqual({ kind: "error", mode: "login", code: "signup_unavailable" });
    expect(await count(`SELECT COUNT(*) AS n FROM users`)).toBe(users);
    expect(await listIdentities(db, "u3")).toEqual([]);
  });

  it("refuses to attach an identity that belongs to another account", async () => {
    const { r } = await flow("link", "u2", "google-sub-1", {}, { sessionUserId: "u2" });
    expect(r).toEqual({ kind: "error", mode: "link", code: "linked_elsewhere" });
    expect((await listIdentities(db, "u1")).length).toBe(1);
    expect(await listIdentities(db, "u2")).toEqual([]);
  });

  it("rejects a forged/missing state cookie, a reused state and a different signed-in user", async () => {
    expect((await flow("link", "u2", "g-x", {}, { cookie: "not-the-state" })).r).toEqual({ kind: "error", mode: null, code: "state" });
    expect((await flow("link", "u2", "g-x", {}, { cookie: null })).r).toEqual({ kind: "error", mode: null, code: "state" });
    expect((await flow("link", "u2", "g-x", {}, { sessionUserId: "u1" })).r).toEqual({ kind: "error", mode: "link", code: "session_mismatch" });
    const { state } = await flow("link", "u2", "g-y", {}, { sessionUserId: "u2" });
    const again = await handleCallback(db, "google", { code: "c", state, cookieState: state, sessionUserId: "u2", origin: ORIGIN }, cfg, fakeProvider(async () => "x", () => ""));
    expect(again).toEqual({ kind: "error", mode: null, code: "state" });
  });

  it("a token for another app or with a wrong nonce does not link", async () => {
    expect((await flow("link", "u2", "g-z", { aud: "another-client" })).r).toMatchObject({ code: "token" });
    expect((await flow("link", "u2", "g-z", { nonce: "replayed" })).r).toMatchObject({ code: "token" });
    expect(await count(`SELECT COUNT(*) AS n FROM auth_identities WHERE subject = 'g-z'`)).toBe(0);
  });

  it("marks Apple's private relay address and does not show it as a normal e-mail", async () => {
    await flow("link", "u2", "g-relay", { email: "abc123@privaterelay.appleid.com" }, { sessionUserId: "u2" });
    expect((await listIdentities(db, "u2"))[0].email_is_private).toBe(1);
  });

  it("unlinks only while another way in remains", async () => {
    const [g] = await listIdentities(db, "u1");
    expect(await unlinkIdentity(db, "u2", g.id)).toBe("not_found"); // not yours
    expect(await unlinkIdentity(db, "u1", g.id)).toBe("ok"); // password remains
    await flow("link", "u4", "g-only", {}, { sessionUserId: "u4" }); // u4 has no password
    const [only] = await listIdentities(db, "u4");
    expect(await unlinkIdentity(db, "u4", only.id)).toBe("last_method");
  });
});

describe("sign-up with Google (new users)", () => {
  it("opens a new password-less account for a verified, unused e-mail and sends it to onboarding", async () => {
    const users = await count(`SELECT COUNT(*) AS n FROM users`);
    const { r } = await flow("signup", null, "google-new-1", { email: "New.User@Example.com" });
    expect(r.kind).toBe("login");
    expect((r as { created: boolean }).created).toBe(true);
    const uid = await consumeTicket(db, (r as { ticket: string }).ticket);
    const u = await db.prepare(`SELECT email, password_hash FROM users WHERE id = ?`).bind(uid).first<{ email: string; password_hash: string }>();
    expect(u).toEqual({ email: "new.user@example.com", password_hash: "" });
    expect(await count(`SELECT COUNT(*) AS n FROM user_profiles WHERE user_id = '${uid}'`)).toBe(1);
    expect((await listIdentities(db, uid!)).map((i) => i.provider)).toEqual(["google"]);
    expect(await count(`SELECT COUNT(*) AS n FROM users`)).toBe(users + 1);
  });

  it("the same Google identity signs in again to the same account (sub is the identity, not the e-mail)", async () => {
    const before = await count(`SELECT COUNT(*) AS n FROM users`);
    const { r } = await flow("login", null, "google-new-1", { email: "changed@example.com" });
    expect((r as { created: boolean }).created).toBe(false);
    const uid = await consumeTicket(db, (r as { ticket: string }).ticket);
    expect((await db.prepare(`SELECT email FROM users WHERE id = ?`).bind(uid).first<{ email: string }>())!.email).toBe("new.user@example.com");
    expect(await count(`SELECT COUNT(*) AS n FROM users`)).toBe(before);
  });

  it("refuses with ONE code for unverified, missing or already-registered e-mails (no disclosure, no link)", async () => {
    const before = await count(`SELECT COUNT(*) AS n FROM users`);
    const u1Links = await count(`SELECT COUNT(*) AS n FROM auth_identities WHERE user_id = 'u1'`);
    const a = await flow("signup", null, "g-unverified", { email: "fresh1@example.com", email_verified: false });
    const b = await flow("signup", null, "g-noemail", { email: undefined });
    const c = await flow("signup", null, "g-taken", { email: "U1@T" }); // u1's address, other case
    for (const x of [a.r, b.r, c.r]) expect(x).toEqual({ kind: "error", mode: "signup", code: "signup_unavailable" });
    expect(await count(`SELECT COUNT(*) AS n FROM users`)).toBe(before);
    expect(await count(`SELECT COUNT(*) AS n FROM auth_identities WHERE user_id = 'u1'`)).toBe(u1Links); // nothing linked to u1
    expect(await count(`SELECT COUNT(*) AS n FROM auth_identities WHERE subject IN ('g-unverified','g-noemail','g-taken')`)).toBe(0);
  });

  it("accepts email_verified as the string \"true\" (Google sometimes sends it so)", async () => {
    const { r } = await flow("signup", null, "g-strtrue", { email: "str@example.com", email_verified: "true" });
    expect((r as { created: boolean }).created).toBe(true);
  });

  it("a double click (two flows for one new identity) ends in ONE account", async () => {
    const { createFromIdentity } = await import("@/lib/oauth/flow");
    const claims = { iss: "x", aud: "x", exp: 0, sub: "g-race", email: "race@example.com", email_verified: true };
    const [x, y] = await Promise.all([createFromIdentity(db, "google", claims, "race@example.com", false), createFromIdentity(db, "google", claims, "race@example.com", false)]);
    expect(x && y && x.userId === y.userId).toBe(true);
    expect(await count(`SELECT COUNT(*) AS n FROM users WHERE email = 'race@example.com'`)).toBe(1);
  });

  it("a password-less account can never be signed into with a password", async () => {
    const { verifyPasswordWith } = await import("@/lib/password");
    const r = await verifyPasswordWith("anything-at-all", "", "pepper-for-test-0123456789abcdef");
    expect(r.ok).toBe(false);
  });
});
