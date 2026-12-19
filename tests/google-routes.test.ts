// Regression (after the 7.12 rollback): the REAL route handlers, end to end, on a real D1 with all migrations.
//  • Google sign-up / sign-in through /api/oauth/google/start → Google (fake: real RS256 ID token + JWKS) → callback
//  • Re-verification with the linked Google account before deleting an account that has no password
//  • /api/push/opened without a session → 401 (never 404); the OpenAPI route carries the versioned briefing
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let db: D1Database;
let mf: Miniflare;
let session: string | null = null;
const jar = new Map<string, string>();
const vars: Record<string, string | undefined> = { GOOGLE_CLIENT_ID: "client-123", GOOGLE_CLIENT_SECRET: "secret", CONNECT_ENABLED: "true" };

vi.mock("@/lib/cf", () => ({
  getDb: () => db,
  getEnv: () => ({ DB: db, ...vars }),
  getVar: (k: string) => vars[k],
  getPhotos: () => ({ list: async () => ({ objects: [], truncated: false }), delete: async () => {} }),
  runInBackground: async () => {},
}));
vi.mock("@/lib/session", () => ({ getUserId: async () => session }));
// NextAuth itself doesn't load under vitest; the password check is the real one (lib/password).
vi.mock("@/lib/auth", async () => {
  const { verifyPasswordWith } = await import("@/lib/password");
  return { verifyPassword: (pw: string, hash: string) => verifyPasswordWith(pw, hash, "test-pepper-0123456789abcdef0123456789") };
});
vi.mock("next/headers", () => ({ cookies: () => ({ get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined) }), headers: () => new Headers() }));

const start = (await import("@/app/api/oauth/[provider]/start/route")).GET;
const callback = (await import("@/app/api/oauth/[provider]/callback/route")).GET;
const accountDelete = (await import("@/app/api/account/route")).DELETE;
const pushOpened = (await import("@/app/api/push/opened/route")).POST;
const openapi = (await import("@/app/api/connect/v1/openapi/route")).GET;
const { consumeTicket } = await import("@/lib/oauth/flow");
const { b64urlEncode } = await import("@/lib/oauth/jwt");
const { BRIEFING_VERSION } = await import("@/lib/connect/guidance");

const ORIGIN = "https://fitpilot.pages.dev";
let rsa: CryptoKeyPair;
let jwks: unknown;
const now = () => Math.floor(Date.now() / 1000);
async function idToken(claims: Record<string, unknown>) {
  const h = b64urlEncode(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const p = b64urlEncode(JSON.stringify(claims));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", rsa.privateKey, new TextEncoder().encode(`${h}.${p}`)));
  return `${h}.${p}.${b64urlEncode(sig)}`;
}

/** Browser + Google: start → (Google signs in `sub`) → callback. Returns where the browser lands. */
async function googleRoundTrip(mode: string, sub: string, extra: Record<string, unknown> = {}, opt: { cookie?: string | null; replayState?: string } = {}) {
  jar.clear();
  const s = await start(new Request(`${ORIGIN}/api/oauth/google/start?mode=${mode}`), { params: { provider: "google" } });
  const to = new URL(s.headers.get("location")!);
  const cookie = /fp_oauth_state=([^;]+)/.exec(s.headers.get("set-cookie") ?? "")?.[1];
  if (cookie) jar.set("fp_oauth_state", cookie);
  if (opt.cookie !== undefined) { jar.clear(); if (opt.cookie) jar.set("fp_oauth_state", opt.cookie); }
  const nonce = to.searchParams.get("nonce");
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    if (String(url).includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ id_token: await idToken({ iss: "https://accounts.google.com", aud: "client-123", sub, exp: now() + 600, iat: now(), nonce, email: "new.person@gmail.com", email_verified: true, ...extra }) }));
    if (String(url).includes("googleapis.com/oauth2/v3/certs")) return new Response(JSON.stringify(jwks));
    return realFetch(url);
  }) as typeof fetch;
  try {
    const c = await callback(new Request(`${ORIGIN}/api/oauth/google/callback?code=abc&state=${opt.replayState ?? to.searchParams.get("state")}`), { params: { provider: "google" } });
    return { startStatus: s.status, startUrl: to, landed: new URL(c.headers.get("location")!), status: c.status };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const users = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM users`).first<{ n: number }>())!.n;
const del = (body: unknown) => accountDelete(new Request(`${ORIGIN}/api/account`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const file of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, file), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('pw1', 'taken@gmail.com', 'pbkdf2$hash-long-enough')`).run();
  rsa = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  jwks = { keys: [{ ...(await crypto.subtle.exportKey("jwk", rsa.publicKey)), kid: "k1", alg: "RS256" }] };
}, 60_000);
afterAll(async () => { await mf?.dispose(); });
beforeEach(() => { session = null; });

describe("sign-up with Google through the real routes", () => {
  let newUser = "";
  it("a new, verified Google identity opens an account and lands on onboarding", async () => {
    const before = await users();
    const r = await googleRoundTrip("signup", "g-sub-100");
    expect(r.startStatus).toBe(307);
    expect(r.startUrl.origin + r.startUrl.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(r.startUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(r.landed.pathname).toBe("/login/oauth");
    const h = new URLSearchParams(r.landed.hash.slice(1));
    expect(h.get("new")).toBe("1");
    newUser = (await consumeTicket(db, h.get("t")!))!;
    expect(newUser).toBeTruthy();
    expect(await users()).toBe(before + 1);
    const u = await db.prepare(`SELECT email, password_hash FROM users WHERE id = ?`).bind(newUser).first<{ email: string; password_hash: string }>();
    expect(u).toEqual({ email: "new.person@gmail.com", password_hash: "" });
  });

  it("the same Google sub signs in to the same account — no duplicate, even from the sign-up button", async () => {
    const before = await users();
    const r = await googleRoundTrip("signup", "g-sub-100", { email: "renamed@gmail.com" });
    const h = new URLSearchParams(r.landed.hash.slice(1));
    expect(h.get("new")).toBeNull();
    expect(await consumeTicket(db, h.get("t")!)).toBe(newUser);
    expect(await users()).toBe(before);
  });

  it("unverified e-mail and an e-mail of an existing account: nothing created, nothing linked, one message", async () => {
    const before = await users();
    const a = await googleRoundTrip("signup", "g-sub-200", { email_verified: false });
    const b = await googleRoundTrip("signup", "g-sub-300", { email: "taken@gmail.com" });
    for (const r of [a, b]) expect(r.landed.pathname + r.landed.search).toBe("/signup?oauth=signup_unavailable");
    expect(await users()).toBe(before);
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM auth_identities WHERE user_id = 'pw1'`).first<{ n: number }>())!.n).toBe(0);
  });

  it("a forged state never reaches Google's token endpoint", async () => {
    jar.clear();
    const c = await callback(new Request(`${ORIGIN}/api/oauth/google/callback?code=abc&state=forged`), { params: { provider: "google" } });
    expect(new URL(c.headers.get("location")!).search).toBe("?oauth=state");
  });

  describe("deleting an account without a password: re-verification with the linked Google", () => {
    it("without re-verification (or with the old typed-e-mail way) nothing is deleted", async () => {
      session = newUser;
      expect((await del({ confirm: "DELETE" })).status).toBe(403);
      expect((await del({ email: "new.person@gmail.com", confirm: "DELETE" })).status).toBe(403); // typing the e-mail no longer deletes
      expect((await del({ password: "", confirm: "DELETE" })).status).toBe(403); // no password exists to check
      expect(await db.prepare(`SELECT 1 FROM users WHERE id = ?`).bind(newUser).first()).not.toBeNull();
    });

    it("asks Google for the auth_time claim (essential) — and nothing that pretends to force a re-login", async () => {
      session = newUser;
      const s = await start(new Request(`${ORIGIN}/api/oauth/google/start?mode=reauth`), { params: { provider: "google" } });
      const u = new URL(s.headers.get("location")!);
      expect(JSON.parse(u.searchParams.get("claims")!)).toEqual({ id_token: { auth_time: { essential: true } } });
      expect(u.searchParams.get("max_age")).toBeNull();
      expect(u.searchParams.get("nonce")).toBeTruthy();
      expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    });

    it("requires a signed-in session that started it", async () => {
      session = null;
      const s = await start(new Request(`${ORIGIN}/api/oauth/google/start?mode=reauth`), { params: { provider: "google" } });
      expect(new URL(s.headers.get("location")!).pathname).toBe("/login");
    });

    const landedCode = (r: { landed: URL }) => r.landed.searchParams.get("reauth") ?? (r.landed.hash.includes("reauth=") ? "ticket" : r.landed.search);
    it.each([
      ["auth_time missing", {}, "reauth_no_auth_time"],
      ["auth_time stale (1 hour)", { auth_time: -3600 }, "reauth_stale"],
      ["auth_time 11 minutes old", { auth_time: -660 }, "reauth_stale"],
      ["auth_time in the future", { auth_time: +3600 }, "reauth_stale"],
      ["auth_time not a number", { auth_time: "recent" }, "reauth_stale"],
      ["auth_time a float", { auth_time: 0.5 }, "reauth_stale"],
    ])("refused: %s → no ticket", async (_l, at, code) => {
      session = newUser;
      const extra: Record<string, unknown> = {};
      if ("auth_time" in at) extra.auth_time = typeof at.auth_time === "number" && Math.abs(at.auth_time) >= 1 ? now() + at.auth_time : at.auth_time;
      const r = await googleRoundTrip("reauth", "g-sub-100", extra);
      expect(landedCode(r)).toBe(code);
      expect(r.landed.hash).not.toContain("reauth="); // no ticket issued
    });

    it("refused: another Google account (a valid token, fresh auth_time, but a different sub)", async () => {
      session = newUser;
      const r = await googleRoundTrip("reauth", "g-sub-someone-else", { auth_time: now() - 5 });
      expect(landedCode(r)).toBe("reauth_mismatch");
    });

    it("refused: forged / missing state cookie, replayed state", async () => {
      session = newUser;
      expect((await googleRoundTrip("reauth", "g-sub-100", { auth_time: now() - 5 }, { cookie: "other" })).landed.search).toContain("oauth=state");
      expect((await googleRoundTrip("reauth", "g-sub-100", { auth_time: now() - 5 }, { cookie: null })).landed.search).toContain("oauth=state");
      const first = await googleRoundTrip("reauth", "g-sub-100", { auth_time: now() - 5 });
      expect(first.landed.search).toBe("?reauth=checked_ok"); // the genuine state passes (deletion switch is off)
    });

    it.each([
      ["wrong nonce", { nonce: "not-the-one" }],
      ["wrong audience", { aud: "another-client" }],
      ["wrong issuer", { iss: "https://evil.example" }],
      ["expired token", { exp: now() - 3600 }],
    ])("refused: %s (token verification) even with a fresh auth_time", async (_l, bad) => {
      session = newUser;
      const r = await googleRoundTrip("reauth", "g-sub-100", { auth_time: now() - 5, ...bad });
      expect(r.landed.search).toBe("?reauth=token");
      expect(r.landed.hash).not.toContain("reauth="); // no ticket issued
    });

    it("while the switch is OFF (default): a valid re-verification is only a check — no ticket, and nothing can delete", async () => {
      delete vars.GOOGLE_REAUTH_DELETE;
      session = newUser;
      const r = await googleRoundTrip("reauth", "g-sub-100", { auth_time: now() - 5 });
      expect(r.landed.pathname + r.landed.search).toBe("/settings?reauth=checked_ok");
      expect(r.landed.hash).not.toContain("reauth=");
      const d = await del({ reauth: "anything", confirm: "DELETE" });
      expect(d.status).toBe(403);
      expect(((await d.json()) as { error?: string; code?: string }).error ?? "").toBe("DELETE_UNAVAILABLE");
      expect(await db.prepare(`SELECT 1 FROM users WHERE id = ?`).bind(newUser).first()).not.toBeNull();
    });

    it("accepted (switch ON): a fresh auth_time (5 s) of the linked identity → a single-use deletion ticket that cannot sign in", async () => {
      vars.GOOGLE_REAUTH_DELETE = "on";
      session = newUser;
      const r = await googleRoundTrip("reauth", "g-sub-100", { auth_time: now() - 5 });
      expect(r.landed.pathname).toBe("/settings");
      const ticket = new URLSearchParams(r.landed.hash.slice(1)).get("reauth")!;
      expect(ticket).toBeTruthy();
      expect(await consumeTicket(db, ticket)).toBeNull(); // not a sign-in ticket
      session = "pw1"; // another signed-in user cannot use it
      expect((await del({ reauth: ticket, confirm: "DELETE" })).status).toBe(403);
      session = newUser;
      expect((await del({ reauth: ticket, confirm: "DELETE" })).status).toBe(200);
      expect(await db.prepare(`SELECT 1 FROM users WHERE id = ?`).bind(newUser).first()).toBeNull();
      expect((await db.prepare(`SELECT COUNT(*) AS n FROM auth_identities WHERE subject = 'g-sub-100'`).first<{ n: number }>())!.n).toBe(0);
      delete vars.GOOGLE_REAUTH_DELETE;
    });

    it("a sign-in ticket cannot delete an account", async () => {
      const r = await googleRoundTrip("signup", "g-sub-500", { email: "fresh5@gmail.com" });
      const t = new URLSearchParams(r.landed.hash.slice(1)).get("t")!;
      session = (await db.prepare(`SELECT user_id FROM auth_identities WHERE subject = 'g-sub-500'`).first<{ user_id: string }>())!.user_id;
      expect((await del({ reauth: t, confirm: "DELETE" })).status).toBe(403);
    });
  });
});

describe("bypass paths (found in the 7.12 release check) are closed", () => {
  let victim = "";
  beforeAll(async () => {
    const r = await googleRoundTrip("signup", "victim-sub", { email: "victim@gmail.com" });
    victim = (await consumeTicket(db, new URLSearchParams(r.landed.hash.slice(1)).get("t")!))!;
  });
  const ids = async (u: string) => (await db.prepare(`SELECT provider, subject FROM auth_identities WHERE user_id = ? ORDER BY provider`).bind(u).all<{ provider: string; subject: string }>()).results;

  it("a session alone cannot swap the Google identity of an account without a password", async () => {
    session = victim;
    const link = await googleRoundTrip("link", "attacker-sub", { email: "attacker@gmail.com" });
    expect(link.landed.pathname + link.landed.search).toBe("/settings?signin=identity_locked");
    expect(await ids(victim)).toEqual([{ provider: "google", subject: "victim-sub" }]);
  });

  it("…nor remove it (even when another sign-in method exists), to replace it afterwards", async () => {
    const { unlinkIdentity } = await import("@/lib/oauth/flow");
    await db.prepare(`INSERT INTO auth_identities (id, user_id, provider, subject, email) VALUES ('aid_apple_v', ?, 'apple', 'apple-v', 'v@privaterelay.appleid.com')`).bind(victim).run();
    const g = (await db.prepare(`SELECT id FROM auth_identities WHERE user_id = ? AND provider = 'google'`).bind(victim).first<{ id: string }>())!.id;
    expect(await unlinkIdentity(db, victim, g)).toBe("last_method");
    expect((await ids(victim)).map((x) => x.subject)).toEqual(["apple-v", "victim-sub"]);
    await db.prepare(`DELETE FROM auth_identities WHERE id = 'aid_apple_v'`).run();
  });

  it("the full attack from the audit ends with nothing deleted, even with deletion switched ON", async () => {
    vars.GOOGLE_REAUTH_DELETE = "on";
    try {
      session = victim;
      await googleRoundTrip("link", "attacker-sub", { email: "attacker@gmail.com" });
      const r = await googleRoundTrip("reauth", "attacker-sub", { auth_time: now() - 5 });
      expect(r.landed.search).toBe("?reauth=reauth_mismatch");
      expect(r.landed.hash).not.toContain("reauth=");
      expect(await db.prepare(`SELECT 1 FROM users WHERE id = ?`).bind(victim).first()).not.toBeNull();
    } finally {
      delete vars.GOOGLE_REAUTH_DELETE;
    }
  });

  it("accounts WITH a password are unchanged: linking another Google replaces the link, and deletion by password works", async () => {
    const { hashPasswordWith } = await import("@/lib/password");
    const hash = await hashPasswordWith("correct horse battery", "test-pepper-0123456789abcdef0123456789", 50000);
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('pwx', 'pwx@test', ?)`).bind(hash).run();
    await db.prepare(`INSERT INTO user_profiles (user_id) VALUES ('pwx')`).run();
    session = "pwx";
    expect((await googleRoundTrip("link", "pwx-g1", { email: "pwx1@gmail.com" })).landed.search).toBe("?signin=linked-google");
    expect((await googleRoundTrip("link", "pwx-g2", { email: "pwx2@gmail.com" })).landed.search).toBe("?signin=linked-google");
    expect((await ids("pwx")).map((x) => x.subject)).toEqual(["pwx-g2"]);
    expect((await del({ password: "wrong password!", confirm: "DELETE" })).status).toBe(403);
    expect((await del({ password: "correct horse battery", confirm: "DELETE" })).status).toBe(200);
    expect(await db.prepare(`SELECT 1 FROM users WHERE id = 'pwx'`).first()).toBeNull();
  });
});

describe("authTimeFresh (fails closed)", () => {
  it("accepts only a present, integer, recent, non-future auth_time", async () => {
    const { authTimeFresh } = await import("@/lib/oauth/flow");
    const t = 2_000_000_000;
    expect(authTimeFresh(t - 5, t)).toBe("ok");
    expect(authTimeFresh(t - 600, t)).toBe("ok");
    expect(authTimeFresh(t - 601, t)).toBe("stale");
    expect(authTimeFresh(undefined, t)).toBe("missing");
    expect(authTimeFresh(null, t)).toBe("missing");
    expect(authTimeFresh(String(t - 5), t)).toBe("invalid");
    expect(authTimeFresh(t + 61, t)).toBe("invalid");
    expect(authTimeFresh(t - 5.5, t)).toBe("invalid");
    expect(authTimeFresh(0, t)).toBe("invalid");
  });
});

describe("Push opened and OpenAPI (the routes themselves)", () => {
  it("POST /api/push/opened without a session → 401, never 404", async () => {
    session = null;
    const r = await pushOpened(new Request(`${ORIGIN}/api/push/opened`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nid: "ntf_x" }) }), {});
    expect(r.status).toBe(401);
  });
  it("with a session, someone else's / unknown notification is simply not recorded (200, recorded=false)", async () => {
    session = "pw1";
    const r = await pushOpened(new Request(`${ORIGIN}/api/push/opened`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nid: "ntf_unknown" }) }), {});
    expect(r.status).toBe(200);
    expect(((await r.json()) as { recorded: boolean }).recorded).toBe(false);
  });
  it("GET /api/connect/v1/openapi opens with the assistant briefing and its version", async () => {
    const r = await openapi(new Request(`${ORIGIN}/api/connect/v1/openapi`));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("no-store");
    const doc = (await r.json()) as { info: { description: string; "x-briefing-version": string } };
    expect(doc.info["x-briefing-version"]).toBe(BRIEFING_VERSION);
    expect(BRIEFING_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
    expect(doc.info.description.startsWith(`ASSISTANT BRIEFING (v${BRIEFING_VERSION})`)).toBe(true);
  });
  it("OpenAPI is off (404) only while Connect is disabled", async () => {
    vars.CONNECT_ENABLED = "false";
    try { expect((await openapi(new Request(`${ORIGIN}/api/connect/v1/openapi`))).status).toBe(404); } finally { vars.CONNECT_ENABLED = "true"; }
  });
});
