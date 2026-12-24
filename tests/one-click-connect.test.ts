// One-click assistant connection (migration 0017) on a real local D1 with ALL migrations 0001–0017:
// one shared connection layer (same token row, scopes, revoke and audit for every channel), single-use
// short-lived codes, minimal default scopes, immediate server-side disconnect, approval still required,
// user isolation, the public exchange route (no-store, uniform errors, rate limit) and the screen's first paint.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
const vars: Record<string, string | undefined> = { CONNECT_ENABLED: "true" };
let viewerId: string | null = null;
vi.mock("@/lib/cf", () => ({
  getDb: () => db,
  getEnv: () => ({ DB: db, ...vars }),
  getVar: (n: string) => vars[n],
  runInBackground: async (p: Promise<unknown>) => {
    await p.catch(() => {});
  },
}));
vi.mock("@/lib/session", () => ({ getUserId: async () => viewerId }));
vi.mock("@/lib/viewer", async (orig) => ({
  ...((await orig()) as object),
  getViewer: async () => (viewerId ? { userId: viewerId, tz: "Asia/Jerusalem", locale: "he" } : null),
}));
vi.mock("next/navigation", () => ({ redirect: () => undefined, useRouter: () => ({ refresh() {}, push() {} }) }));
vi.mock("@/components/ui/Toast", () => ({ toast: () => {} }));

const P = await import("@/lib/connect/pairing");
const { createToken, listTokens, revokeToken } = await import("@/lib/connect/tokens");
const { authenticate } = await import("@/lib/connect/auth");
const { handleTool } = await import("@/lib/connect/dispatch");
const { PAIRING_DEFAULT_SCOPES, READ_SCOPES } = await import("@/lib/connect/scopes");
const { pairingMessage, whatsappLink } = await import("@/lib/connect/activation");
const { openApiDocument } = await import("@/lib/connect/openapi");
const pairRoute = await import("@/app/api/connect/v1/pair/route");
const manageRoute = await import("@/app/api/connect/manage/pairings/route");
const pairingIdRoute = await import("@/app/api/connect/manage/pairings/[id]/route");
const tokenIdRoute = await import("@/app/api/connect/manage/tokens/[id]/route");
const OC = await import("@/components/connect/OneClickConnect");
const { default: ConnectFlow } = await import("@/components/connect/ConnectFlow");

let mf: Miniflare;
const A = "usr_pair_a";
const B = "usr_pair_b";
const ORIGIN = "https://app.test";

const bearer = (key: string) => new Request(`${ORIGIN}/api/connect/v1/tools/get_today`, { headers: { authorization: `Bearer ${key}` } });
const pairReq = (body: unknown, ip = "203.0.113.7") =>
  new Request(`${ORIGIN}/api/connect/v1/pair`, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: typeof body === "string" ? body : JSON.stringify(body) });
const sameOrigin = (url: string, method: string, body?: unknown) =>
  new Request(url, { method, headers: { origin: ORIGIN, "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  for (const u of [A, B]) {
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')`).bind(u, `${u}@test`).run();
    await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), 'Asia/Jerusalem')`).bind(u).run();
  }
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("codes", () => {
  it("format XXXX-XXXX from the unambiguous alphabet, and different every time", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const c = P.newPairingCode();
      expect(c).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
      seen.add(c);
    }
    expect(seen.size).toBe(300);
  });
  it("normalises spacing/case and rejects malformed or ambiguous input", () => {
    expect(P.normalizeCode(" k7m4 qx9p ")).toBe("K7M4QX9P");
    expect(P.normalizeCode("K7M4-QX9P")).toBe("K7M4QX9P");
    for (const bad of ["K7M4-QX9", "K7M4-QX9PP", "O7M4-QX9P", "I7M4-QX9P", "", null, 12345678, { code: "x" }]) expect(P.normalizeCode(bad)).toBeNull();
  });
});

describe("pairing → shared connection layer", () => {
  let code = "";
  let pairingId = "";
  let tokenKey = "";
  let tokenId = "";

  it("creating a code stores only its hash, with the minimal default scopes, and logs it", async () => {
    const r = await P.createPairing(db, A, { name: "Instinct" });
    if (!r.ok) throw new Error("create");
    code = r.code;
    pairingId = r.id;
    const row = await db.prepare(`SELECT * FROM connect_pairings WHERE id = ?`).bind(r.id).first<any>();
    expect(JSON.stringify(row)).not.toContain(code.replace("-", ""));
    expect(JSON.stringify(row)).not.toContain(code);
    expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(row.scopes)).toEqual(PAIRING_DEFAULT_SCOPES);
    const ttl = new Date(row.expires_at).getTime() - new Date(row.created_at).getTime();
    expect(ttl).toBe(10 * 60_000);
    expect((await db.prepare(`SELECT COUNT(*) n FROM assistant_actions WHERE user_id = ? AND tool = 'pair_create'`).bind(A).first<any>()).n).toBe(1);
    expect((await P.getPairing(db, A, r.id))!.status).toBe("pending");
  });

  it("minimal default: read + new-entry proposals + delivery coordination; NO edit, NO context (saved without approval)", () => {
    expect(PAIRING_DEFAULT_SCOPES).toEqual(expect.arrayContaining([...READ_SCOPES, "propose:meal", "propose:water", "propose:weight", "propose:workout", "report:delivery"]));
    expect(PAIRING_DEFAULT_SCOPES).not.toContain("propose:edit");
    expect(PAIRING_DEFAULT_SCOPES).not.toContain("propose:context");
    expect(PAIRING_DEFAULT_SCOPES.every((s) => !/delete|admin|settings|target|plan/.test(s))).toBe(true);
  });

  it("the exchange issues an ORDINARY assistant key (same table/auth), marked channel 'pairing', and logs it", async () => {
    const r = await P.redeemPairing(db, code.toLowerCase().replace("-", " "));
    if (!r.ok) throw new Error(r.code);
    tokenKey = r.token;
    tokenId = r.tokenId;
    expect(r.userId).toBe(A);
    expect(r.token).toMatch(/^fpc_[A-Za-z0-9_-]{43}$/);
    const auth = await authenticate(db, bearer(tokenKey));
    expect(auth.ok && auth.token.userId).toBe(A);
    expect(auth.ok && auth.token.scopes).toEqual(PAIRING_DEFAULT_SCOPES);
    const listed = (await listTokens(db, A)).find((t) => t.id === tokenId)!;
    expect(listed.channel).toBe("pairing");
    expect(listed.status).toBe("waiting");
    expect((await db.prepare(`SELECT COUNT(*) n FROM assistant_actions WHERE token_id = ? AND tool = 'pair_redeem' AND kind = 'token'`).bind(tokenId).first<any>()).n).toBe(1);
    const st = await P.getPairing(db, A, pairingId);
    expect(st!.status).toBe("connected");
    expect(st!.tokenId).toBe(tokenId);
  });

  it("single use: the same code never works twice", async () => {
    expect(await P.redeemPairing(db, code)).toEqual({ ok: false, code: "INVALID_CODE" });
  });

  it("a meal the user did NOT confirm in chat is only a proposal: nothing saved until the user approves in the app", async () => {
    const meal = { clientRequestId: "pair-meal-1", mealSlot: "lunch", items: [{ name: "סלט", grams: 150, origin: "reported", manual: { calories: 150, protein: 4, carbs: 12, fat: 9 } }] };
    const res = await handleTool(
      new Request(`${ORIGIN}/api/connect/v1/tools/propose_meal`, { method: "POST", headers: { authorization: `Bearer ${tokenKey}`, "content-type": "application/json" }, body: JSON.stringify(meal) }),
      "propose_meal"
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.approvalRequired).toBe(true);
    const prop = await db.prepare(`SELECT status, token_id FROM assistant_proposals WHERE user_id = ? AND kind = 'meal'`).bind(A).first<any>();
    expect(prop).toEqual({ status: "pending", token_id: tokenId });
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM meals WHERE user_id = ?`).bind(A).first<any>()).n).toBe(0);
  });

  it("the default connection cannot save context or edit entries (403 missing scope)", async () => {
    for (const tool of ["propose_context", "propose_fix_amount"]) {
      const res = await handleTool(
        new Request(`${ORIGIN}/api/connect/v1/tools/${tool}`, { method: "POST", headers: { authorization: `Bearer ${tokenKey}`, "content-type": "application/json" }, body: JSON.stringify({ clientRequestId: `pair-${tool}`, type: "constraint", text: "x" }) }),
        tool
      );
      expect(res.status).toBe(403);
    }
  });

  it("disconnect is immediate on the server: the very next call with the key is 401, and the screen shows 'revoked'", async () => {
    viewerId = A;
    const res = await tokenIdRoute.DELETE(sameOrigin(`${ORIGIN}/api/connect/manage/tokens/${tokenId}`, "DELETE"), { params: { id: tokenId } });
    expect(res.status).toBe(200);
    const auth = await authenticate(db, bearer(tokenKey));
    expect(auth).toEqual({ ok: false, status: 401 });
    expect((await P.getPairing(db, A, pairingId))!.status).toBe("revoked");
    viewerId = null;
  });
});

describe("single use under concurrency, expiry, cancel, one live code", () => {
  it("8 parallel exchanges of one code → exactly one key", async () => {
    const r = await P.createPairing(db, A, { name: "Instinct" });
    if (!r.ok) throw new Error("create");
    const results = await Promise.all(Array.from({ length: 8 }, () => P.redeemPairing(db, r.code)));
    expect(results.filter((x) => x.ok)).toHaveLength(1);
    expect(results.filter((x) => !x.ok && x.code === "INVALID_CODE")).toHaveLength(7);
    expect((await db.prepare(`SELECT COUNT(*) n FROM assistant_tokens WHERE id IN (SELECT token_id FROM connect_pairings WHERE id = ?)`).bind(r.id).first<any>()).n).toBe(1);
  });

  it("an expired code is refused (same answer as a wrong one)", async () => {
    const past = new Date(Date.now() - 11 * 60_000);
    const r = await P.createPairing(db, A, { name: "Instinct" }, past);
    if (!r.ok) throw new Error("create");
    expect(await P.redeemPairing(db, r.code)).toEqual({ ok: false, code: "INVALID_CODE" });
    expect((await P.getPairing(db, A, r.id))!.status).toBe("expired");
  });

  it("a cancelled code is refused; a new code cancels the previous unused one", async () => {
    const first = await P.createPairing(db, A, { name: "Instinct" });
    const second = await P.createPairing(db, A, { name: "Instinct" });
    if (!first.ok || !second.ok) throw new Error("create");
    expect((await P.getPairing(db, A, first.id))!.status).toBe("cancelled");
    expect(await P.redeemPairing(db, first.code)).toEqual({ ok: false, code: "INVALID_CODE" });
    expect(await P.cancelPairing(db, A, second.id)).toBe(true);
    expect(await P.redeemPairing(db, second.code)).toEqual({ ok: false, code: "INVALID_CODE" });
  });

  it("user isolation: another user cannot read or cancel my pairing", async () => {
    const r = await P.createPairing(db, A, { name: "Instinct" });
    if (!r.ok) throw new Error("create");
    expect(await P.getPairing(db, B, r.id)).toBeNull();
    expect(await P.cancelPairing(db, B, r.id)).toBe(false);
    expect((await P.getPairing(db, A, r.id))!.status).toBe("pending");
  });

  it("the 10-connection limit applies to pairing too (same layer)", async () => {
    for (let i = 0; i < 10; i++) await createToken(db, B, `k${i}`, ["read:today"], 30);
    expect(await P.createPairing(db, B, { name: "Instinct" })).toEqual({ ok: false, code: "TOO_MANY_TOKENS" });
  });

  it("manual keys are the same kind of connection, recorded as channel 'manual'", async () => {
    const t = await createToken(db, A, "manual-key", ["read:today"], 30);
    if (!t.ok) throw new Error("token");
    expect((await listTokens(db, A)).find((x) => x.id === t.id)!.channel).toBe("manual");
    await revokeToken(db, A, t.id);
  });
});

describe("public exchange route POST /api/connect/v1/pair", () => {
  it("201 with the key once, never cached, with usage instructions; the response never contains the code", async () => {
    const r = await P.createPairing(db, A, { name: "Instinct" });
    if (!r.ok) throw new Error("create");
    const res = await pairRoute.POST(pairReq({ code: r.code }));
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const body = (await res.json()) as any;
    expect(body.data.token).toMatch(/^fpc_/);
    expect(body.data.store.vaultItemName).toBe("FitPilot");
    expect(body.data.use.userAgent).toBe("FitPilot-Assistant/1.0");
    expect(JSON.stringify(body)).not.toContain(r.code);
  });

  it("wrong, malformed and used codes get the identical 400", async () => {
    const a = await pairRoute.POST(pairReq({ code: "ZZZZ-ZZZZ" }, "198.51.100.1"));
    const b = await pairRoute.POST(pairReq("not json", "198.51.100.1"));
    const c = await pairRoute.POST(pairReq({}, "198.51.100.1"));
    for (const res of [a, b, c]) expect(res.status).toBe(400);
    const [ja, jb, jc] = await Promise.all([a.json(), b.json(), c.json()]);
    expect(ja).toEqual(jb);
    expect(jb).toEqual(jc);
  });

  it("rate limit: after 10 failed codes from one address → 429, even for a valid code; other addresses unaffected", async () => {
    const ip = "198.51.100.99";
    for (let i = 0; i < 10; i++) expect((await pairRoute.POST(pairReq({ code: "ZZZZ-ZZZZ" }, ip))).status).toBe(400);
    const r = await P.createPairing(db, A, { name: "Instinct" });
    if (!r.ok) throw new Error("create");
    expect((await pairRoute.POST(pairReq({ code: r.code }, ip))).status).toBe(429);
    expect((await pairRoute.POST(pairReq({ code: r.code }, "198.51.100.100"))).status).toBe(201);
  });

  it("Connect switched off → 404 and nothing issued", async () => {
    const r = await P.createPairing(db, A, { name: "Instinct" });
    if (!r.ok) throw new Error("create");
    vars.CONNECT_ENABLED = undefined;
    expect((await pairRoute.POST(pairReq({ code: r.code }, "192.0.2.5"))).status).toBe(404);
    vars.CONNECT_ENABLED = "true";
    expect((await P.getPairing(db, A, r.id))!.status).toBe("pending");
  });

  it("is documented in the OpenAPI document with no auth", () => {
    const doc = openApiDocument(ORIGIN) as any;
    expect(doc.paths["/api/connect/v1/pair"].post.security).toEqual([]);
  });
});

describe("app routes (signed-in user)", () => {
  it("POST /api/connect/manage/pairings: needs a session and same origin; returns code + prefilled WhatsApp message without any key", async () => {
    viewerId = null;
    expect((await manageRoute.POST(sameOrigin(`${ORIGIN}/api/connect/manage/pairings`, "POST", {}))).status).toBe(401);
    viewerId = A;
    const foreign = new Request(`${ORIGIN}/api/connect/manage/pairings`, { method: "POST", headers: { origin: "https://evil.test", "content-type": "application/json" }, body: "{}" });
    expect((await manageRoute.POST(foreign)).status).toBe(403);
    const res = await manageRoute.POST(sameOrigin(`${ORIGIN}/api/connect/manage/pairings`, "POST", {}));
    expect(res.status).toBe(201);
    const d = (await res.json()) as any;
    expect(d.message).toContain(d.code);
    expect(d.message).not.toMatch(/fpc_/);
    expect(d.whatsappUrl.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(d.whatsappUrl.split("text=")[1])).toBe(d.message);
    // polling + cancel through the routes
    const poll = await pairingIdRoute.GET(new Request(`${ORIGIN}/x`), { params: { id: d.id } });
    expect(((await poll.json()) as any).status).toBe("pending");
    expect((await pairingIdRoute.DELETE(sameOrigin(`${ORIGIN}/api/connect/manage/pairings/${d.id}`, "DELETE"), { params: { id: d.id } })).status).toBe(200);
    viewerId = B;
    expect((await pairingIdRoute.GET(new Request(`${ORIGIN}/x`), { params: { id: d.id } })).status).toBe(404);
    viewerId = null;
  });

  it("with the optional assistant number set, WhatsApp opens that chat directly", async () => {
    vars.CONNECT_ASSISTANT_WHATSAPP = "+972 50-000-0000";
    viewerId = A;
    const d = (await (await manageRoute.POST(sameOrigin(`${ORIGIN}/api/connect/manage/pairings`, "POST", {}))).json()) as any;
    expect(d.whatsappUrl.startsWith("https://wa.me/972500000000?text=")).toBe(true);
    vars.CONNECT_ASSISTANT_WHATSAPP = undefined;
    viewerId = null;
  });
});

describe("message and screen", () => {
  it("the message carries the one-time code, the guide, the exchange endpoint and the User-Agent — never a key", () => {
    const m = pairingMessage("https://fitpilot.pages.dev/", "K7M4-QX9P");
    expect(m).toContain("K7M4-QX9P");
    expect(m).toContain("https://fitpilot.pages.dev/connect/guide#pair");
    expect(m).toContain("https://fitpilot.pages.dev/api/connect/v1/pair");
    expect(m).toContain("FitPilot-Assistant/1.0");
    expect(m).not.toMatch(/fpc_/);
    expect(whatsappLink("x", "123")).toBe("https://wa.me/?text=x");
  });

  it("helpers: countdown and a non-technical permission summary", () => {
    expect(OC.secondsLeft(new Date(Date.now() + 61_500).toISOString())).toBe(61);
    expect(OC.secondsLeft(new Date(Date.now() - 5_000).toISOString())).toBe(0);
    expect(OC.mmss(61)).toBe("1:01");
    const sum = OC.permissionSummary(PAIRING_DEFAULT_SCOPES);
    expect(sum).toHaveLength(3);
    expect(sum.join(" ")).toContain("שאישרתם לה בצ'אט");
    expect(sum.join(" ")).toContain("הערכות תמונה לא ודאיות מחכות לאישור");
  });

  it("first paint of the connection screen: one-click is the main button; the manual key is hidden under 'advanced'; nothing is created on load", () => {
    const html = renderToStaticMarkup(createElement(ConnectFlow, { scopeLabels: { "read:today": "x" } }));
    expect(html).toContain('data-testid="oneclick-start"');
    expect(html).toContain("חיבור Instinct בלחיצה אחת");
    expect(html).toContain("מתקדם: מפתח ידני");
    expect(html).not.toContain('data-testid="connect-instinct"');
    expect(html).not.toContain('data-testid="connect-key"');
  });
});
