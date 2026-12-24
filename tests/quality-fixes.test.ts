// Quality closure (2026-12-06):
//  1. Approve/reject (assistant proposals and coach target changes) accept only same-origin requests,
//     like the key routes — and the normal in-app approval still works.
//  2. Every OpenAPI operation has a stable, unique operationId (= tool name); behaviour unchanged.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
let sessionUser: string | null = null;
const vars: Record<string, string> = { CONNECT_ENABLED: "true" };
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db, ...vars }), getVar: (n: string) => vars[n], runInBackground: async () => {} }));
vi.mock("@/lib/session", () => ({ getUserId: async () => sessionUser }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const decideRoute = await import("@/app/api/connect/manage/proposals/[id]/route");
const coachApprove = await import("@/app/api/coach/approve/route");
const { handleTool } = await import("@/lib/connect/dispatch");
const { createToken } = await import("@/lib/connect/tokens");
const { openApiDocument } = await import("@/lib/connect/openapi");

const APP = "https://fitpilot.pages.dev";
const U = "usr_q";
let mf: Miniflare;
let key = "";

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'q@t', 'x')`).bind(U).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at) VALUES (?, datetime('now'))`).bind(U).run();
  const t = await createToken(db, U, "q", ["propose:water", "propose:meal"], 30);
  if (!t.ok) throw new Error("token");
  key = t.token;
}, 60_000);
afterAll(async () => { await mf?.dispose(); });

// A meal NOT confirmed in chat still waits for the app (since 2026-12-24 water is saved as the user's own report).
const propose = async (crid: string) => {
  const meal = { clientRequestId: crid, mealSlot: "lunch", items: [{ name: `מנה ${crid}`, grams: 100, origin: "reported", manual: { calories: 100, protein: 5, carbs: 10, fat: 3 } }] };
  const r = await handleTool(new Request(`${APP}/api/connect/v1/tools/propose_meal`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(meal) }), "propose_meal");
  const j = (await r.json()) as { proposal: { proposalId: string; status: string } };
  if (j.proposal.status !== "pending") throw new Error("fixture must be pending");
  return j.proposal.proposalId;
};
const decide = (id: string, origin: string | null, decision = "approve") =>
  decideRoute.POST(new Request(`${APP}/api/connect/manage/proposals/${id}`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify({ decision }) }), { params: { id } });

describe("1. approve/reject: same-origin only", () => {
  it("normal in-app approval (same origin, signed in) still works", async () => {
    sessionUser = U;
    const id = await propose("quality-0001");
    const r = await decide(id, APP);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { status: string }).status).toBe("approved");
  });
  it("reject from the app still works", async () => {
    sessionUser = U;
    const id = await propose("quality-0002");
    expect((await decide(id, APP, "reject")).status).toBe(200);
  });
  it("a foreign page, or a request without Origin, is refused — nothing is written", async () => {
    sessionUser = U;
    const id = await propose("quality-0003");
    expect((await decide(id, "https://evil.example")).status).toBe(403);
    expect((await decide(id, null)).status).toBe(403);
    const row = await db.prepare(`SELECT status FROM assistant_proposals WHERE id = ?`).bind(id).first<{ status: string }>();
    expect(row?.status).toBe("pending");
  });
  it("no session → still 401 first (the assistant's key never reaches approval)", async () => {
    sessionUser = null;
    const id = await propose("quality-0004");
    expect((await decide(id, APP)).status).toBe(401);
  });
  it("coach target approval: same origin passes the guard, foreign/missing Origin → 403", async () => {
    sessionUser = U;
    const call = (origin: string | null) =>
      coachApprove.POST(new Request(`${APP}/api/coach/approve`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify({ insightId: "ins_missing", approve: true }) }));
    expect((await call(APP)).status).toBe(404); // passed the guard; unknown insight
    expect((await call("https://evil.example")).status).toBe(403);
    expect((await call(null)).status).toBe(403);
  });
});

describe("2. OpenAPI operationId", () => {
  it("every operation has a unique operationId equal to the tool name (probe = 'probe', pair = 'pair')", () => {
    const doc = openApiDocument(APP) as { paths: Record<string, Record<string, { operationId?: string }>> };
    const ids: string[] = [];
    for (const [p, item] of Object.entries(doc.paths)) {
      for (const op of Object.values(item)) {
        expect(op.operationId).toBeTruthy();
        expect(op.operationId).toBe(p.endsWith("/probe") ? "probe" : p.endsWith("/pair") ? "pair" : p.split("/tools/")[1]);
        ids.push(op.operationId!);
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(33); // + get_delivery_preferences (scheduled pull) + pair (one-click connection) + get_photo_shares (photos sent to the assistant)
  });
});
