// Item 5 — the UI shows the TRUE Google connection state. An account created with email + password has no
// Google identity, and nothing (not a stale ?signin=linked-google URL, not a default) can make Google look
// connected. Real sign-up route, real identities API, real D1 with all migrations.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
let session: string | null = null;
const vars: Record<string, string> = { PASSWORD_PEPPER: "pepper-for-tests-0123456789-abcdefghijklmnop", GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec" };
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db, ...vars }), getVar: (n: string) => vars[n], getAi: () => undefined, runInBackground: async () => {} }));
vi.mock("@/lib/session", () => ({ getUserId: async () => session }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
// Only the next-auth wrapper is replaced; the real PBKDF2 hashing (lib/password) is what runs.
vi.mock("@/lib/auth", async () => {
  const pw = await import("@/lib/password");
  return { hashPassword: (p: string) => pw.hashPasswordWith(p, vars.PASSWORD_PEPPER, 50_000) };
});

const signup = await import("@/app/api/signup/route");
const identities = await import("@/app/api/account/identities/route");
const { signInView } = await import("@/components/settings/SignInMethods");

let mf: Miniflare;
beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const f of fs.readdirSync(path.join(__dirname, "../migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(__dirname, "../migrations", f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

async function ids() {
  const r = await identities.GET();
  return (await r.json()) as { configured: Record<"google" | "apple", boolean>; identities: Array<{ provider: "google" | "apple" }>; hasPassword: boolean };
}

describe("an email/password-only account never shows Google as connected", () => {
  let userId = "";
  it("sign-up with email + password creates NO Google identity", async () => {
    const r = await signup.POST(new Request("https://app.test/api/signup", { method: "POST", headers: { "content-type": "application/json", origin: "https://app.test" }, body: JSON.stringify({ email: "pw-only@test.dev", password: "a-good-password-123" }) }) as never);
    expect(r.status).toBe(200);
    userId = (await db.prepare(`SELECT id FROM users WHERE email = 'pw-only@test.dev'`).first<{ id: string }>())!.id;
    const n = await db.prepare(`SELECT COUNT(*) AS n FROM auth_identities WHERE user_id = ?`).bind(userId).first<{ n: number }>();
    expect(n?.n).toBe(0);
  });
  it("the identities API: Google configured on the server, but NOT linked; the password is real", async () => {
    session = userId;
    const d = await ids();
    expect(d.configured.google).toBe(true); // configured ≠ connected
    expect(d.identities).toEqual([]);
    expect(d.hasPassword).toBe(true);
  });
  it("the card says 'Not connected' — even when the URL says ?signin=linked-google", async () => {
    session = userId;
    const v = signInView(await ids(), "linked-google", "he");
    expect(v.providers.find((x) => x.p === "google")!.linked).toBeNull();
    expect(v.note).toBeNull(); // the stale/hand-made success message is NOT shown
    expect(v.password).toBe(true);
  });
  it("after a real link, it is connected and the success message is shown", async () => {
    await db.prepare(`INSERT INTO auth_identities (id, user_id, provider, subject, email) VALUES ('aid_1', ?, 'google', 'g-sub-1', 'pw-only@test.dev')`).bind(userId).run();
    session = userId;
    const v = signInView(await ids(), "linked-google", "he");
    expect(v.providers.find((x) => x.p === "google")!.linked).not.toBeNull();
    expect(v.note).toContain("Google חובר לחשבון");
  });
  it("a Google-only account (no password) does not claim 'Email & password · Active'", async () => {
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('usr_g', 'g-only@test.dev', '')`).run();
    await db.prepare(`INSERT INTO auth_identities (id, user_id, provider, subject, email) VALUES ('aid_2', 'usr_g', 'google', 'g-sub-2', 'g-only@test.dev')`).run();
    session = "usr_g";
    const d = await ids();
    expect(d.hasPassword).toBe(false);
    expect(signInView(d, null, "he").password).toBe(false);
  });
  it("the card renders the state explicitly (connected / not connected) from that single view", () => {
    const src = fs.readFileSync(path.join(__dirname, "../src/components/settings/SignInMethods.tsx"), "utf8");
    expect(src).toContain('data-state={linked ? "linked" : "not_linked"}');
    expect(src).toContain("history.replaceState"); // the URL message is consumed once
  });
});
