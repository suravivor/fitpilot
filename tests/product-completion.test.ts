// Product completion (7.12.2026) on a real local D1 (Miniflare) with ALL migrations:
// Connect briefing, learning coach, delivery/event ids, Push "opened", photo matching with Tzameret, recipes.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
const vars: Record<string, string> = { CONNECT_ENABLED: "true" };
vi.mock("@/lib/cf", () => ({
  getDb: () => db,
  getEnv: () => ({ DB: db, ...vars }),
  getVar: (n: string) => vars[n],
  runInBackground: async (p: Promise<unknown>) => { await p.catch(() => {}); },
}));
vi.mock("@/lib/session", () => ({ getUserId: async () => null }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const { handleTool } = await import("@/lib/connect/dispatch");
const { createToken } = await import("@/lib/connect/tokens");
const { openApiDocument } = await import("@/lib/connect/openapi");
const { BRIEFING_VERSION } = await import("@/lib/connect/guidance");

let mf: Miniflare;
export const U = "usr_pc";

export async function applyMigrations(d: D1Database) {
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await d.prepare(s).run();
  }
}

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await applyMigrations(db);
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'pc@test', 'x')`).bind(U).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, age, height_cm, sex) VALUES (?, datetime('now'), 35, 175, 'male')`).bind(U).run();
}, 60_000);
afterAll(async () => { await mf?.dispose(); });

async function call(tool: string, token: string, init: { method?: string; body?: unknown; query?: string } = {}) {
  return handleTool(
    new Request(`https://app.test/api/connect/v1/tools/${tool}${init.query ?? ""}`, {
      method: init.method ?? "GET",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: init.body ? JSON.stringify(init.body) : undefined,
    }),
    tool
  );
}

describe("Connect briefing for every assistant", () => {
  it("get_briefing starts with assistant_guidance and a version", async () => {
    const tok = await createToken(db, U, "Instinct", ["read:coach", "read:today"], 30);
    if (!tok.ok) throw new Error("token");
    const res = await call("get_briefing", tok.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-fitpilot-briefing-version")).toBe(BRIEFING_VERSION);
    const body = (await res.json()) as { briefingVersion: string; data: Record<string, unknown> };
    expect(body.briefingVersion).toBe(BRIEFING_VERSION);
    expect(Object.keys(body.data)[0]).toBe("assistant_guidance");
    const g = body.data.assistant_guidance as { version: string; rules: string[]; userWasTold: string[] };
    expect(g.version).toBe(BRIEFING_VERSION);
    expect(g.rules.length).toBeGreaterThanOrEqual(6);
    expect(g.userWasTold).toHaveLength(3);
    expect(typeof body.data.guidance).toBe("string"); // older assistants keep working
  });

  it("every read tool carries the version, so already-connected assistants learn about updates", async () => {
    const tok = await createToken(db, U, "Old assistant", ["read:today"], 30);
    if (!tok.ok) throw new Error("token");
    const body = (await (await call("get_today", tok.token)).json()) as { briefingVersion: string };
    expect(body.briefingVersion).toBe(BRIEFING_VERSION);
  });

  it("text format starts with the briefing", async () => {
    const tok = await createToken(db, U, "Text", ["read:coach"], 30);
    if (!tok.ok) throw new Error("token");
    const t = await (await call("get_briefing", tok.token, { query: "?format=text" })).text();
    expect(t.startsWith(`תדריך לעוזרת (גרסה ${BRIEFING_VERSION})`)).toBe(true);
  });

  it("the OpenAPI description opens with the assistant briefing", () => {
    const doc = openApiDocument("https://app.test") as { info: { description: string; "x-briefing-version": string } };
    expect(doc.info.description.startsWith(`ASSISTANT BRIEFING (v${BRIEFING_VERSION})`)).toBe(true);
    expect(doc.info["x-briefing-version"]).toBe(BRIEFING_VERSION);
  });
});

// ── Learning coach ───────────────────────────────────────────────────────────────────────────────
const L = await import("@/lib/coach/learning");
const { runForUser } = await import("@/lib/coach/engine");
const { buildSnapshot } = await import("@/lib/coach/snapshot");
const { markPushOpened, listMessages } = await import("@/lib/repo/coach");
const { coordinationState } = await import("@/lib/coach/coordination");
const tickUser = { userId: U, locale: "he" as const, tz: "Asia/Jerusalem", name: null, profile: { age: 35, height_cm: 175, sex: "male", activity_level: "moderate", dietary_prefs: null, allergies: null, training_days_per_week: 3 } };
const snapAt = (iso: string) => buildSnapshot(db, tickUser, new Date(iso));
const rec = (event: string) => db.prepare(`SELECT * FROM coach_recommendations WHERE user_id = ? AND event_id = ?`).bind(U, event).first<Record<string, unknown>>();

async function meal(date: string, protein: number, kcal: number, id: string) {
  await db.prepare(`INSERT INTO meals (id, user_id, logged_at, local_date, meal_slot) VALUES (?, ?, ?, ?, 'lunch')`).bind(id, U, `${date} 09:00:00`, date).run();
  await db.prepare(`INSERT INTO meal_items (id, meal_id, food_name, quantity, calories_kcal, protein_g, carbs_g, fat_g) VALUES (?, ?, 'x', 100, ?, ?, 10, 10)`).bind(`${id}i`, id, kcal, protein).run();
}

describe("learning coach on a real schema", () => {
  beforeAll(async () => {
    await db.prepare(`INSERT INTO nutrition_targets (id, user_id, calories_kcal, protein_g, carbs_g, fat_g, effective_from, source) VALUES ('nt1', ?, 2200, 160, 220, 70, '2026-11-01', 'USER')`).bind(U).run();
    // Logged on 3 earlier days, so the coach treats the user as an active logger.
    for (const d of ["2026-12-04", "2026-12-05", "2026-12-06"]) await meal(d, 150, 2000, `m${d}`);
    await meal("2026-12-08", 30, 500, "m8");
  });

  it("an actionable coach message becomes a tracked recommendation with the shared event id", async () => {
    const rep = await runForUser(db, tickUser, new Date("2026-12-08T14:00:00Z"), false); // 16:00 in Israel
    expect(rep.generated).toContain("protein:2026-12-08");
    const r = await rec("protein:2026-12-08");
    expect(r).toMatchObject({ topic: "protein", status: "suggested", target: 160, baseline: 30, local_date: "2026-12-08", due_date: "2026-12-08", channel: "app" });
    const msgs = await listMessages(db, U, 20);
    const m = msgs.find((x) => x.body.includes("חלבון") && x.rec_id);
    expect(m?.rec_status).toBe("suggested");
    expect(JSON.parse(m!.data_json!).eventId).toBe("protein:2026-12-08");
  });

  it("the assistant sees it with the event id, reports the user's answer, and is not asked to deliver it again", async () => {
    const tok = await createToken(db, U, "Instinct LC", ["read:coach", "report:delivery"], 30);
    if (!tok.ok) throw new Error("token");
    const before = await coordinationState(db, U, new Date(Date.now() - 3600_000));
    expect(before.toDeliver.map((x) => x.eventId)).toContain("protein:2026-12-08");
    const res = await call("report_delivery", tok.token, { method: "POST", body: { topic: "protein", eventId: "protein:2026-12-08", outcome: "accepted" } });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { recorded: { recommendation: string } }).recorded.recommendation).toBe("accepted");
    expect(await rec("protein:2026-12-08")).toMatchObject({ status: "accepted", channel: "assistant" });
    const after = await coordinationState(db, U, new Date(Date.now() - 3600_000));
    expect(after.toDeliver.map((x) => x.eventId)).not.toContain("protein:2026-12-08");
    expect(after.assistantDeliveredEventIds).toContain("protein:2026-12-08");
    expect(after.limits.maxPushPerDay).toBeGreaterThan(0);
  });

  it("an assistant cannot report 'done' and cannot touch another user's event", async () => {
    const tok = await createToken(db, U, "Instinct LC2", ["report:delivery"], 30);
    if (!tok.ok) throw new Error("token");
    expect((await call("report_delivery", tok.token, { method: "POST", body: { topic: "protein", eventId: "protein:2026-12-08", outcome: "done" } })).status).toBe(400);
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('usr_other', 'o@test', 'x')`).run();
    await db.prepare(`INSERT INTO coach_recommendations (id, user_id, event_id, topic, local_date, due_date) VALUES ('rec_o', 'usr_other', 'water:2026-12-08:1', 'water', '2026-12-08', '2026-12-08')`).run();
    await call("report_delivery", tok.token, { method: "POST", body: { topic: "water", eventId: "water:2026-12-08:1", outcome: "rejected" } });
    expect((await db.prepare(`SELECT status FROM coach_recommendations WHERE id = 'rec_o'`).first<{ status: string }>())!.status).toBe("suggested");
  });

  it("'done' is measured from the logged data, the same day", async () => {
    await meal("2026-12-08", 120, 900, "m8b"); // 30 + 120 = 150 ≥ 90% of 160
    await L.evaluateOpen(db, await snapAt("2026-12-08T18:00:00Z"));
    expect(await rec("protein:2026-12-08")).toMatchObject({ status: "done", outcome: "followed", outcome_value: 150 });
  });

  it("no answer and not done by the due date → ignored; accepted but not done → missed", async () => {
    await db.prepare(`INSERT INTO coach_recommendations (id, user_id, event_id, topic, local_date, target, due_date) VALUES ('r_w', ?, 'water:2026-12-08:t', 'water', '2026-12-08', 2500, '2026-12-08'), ('r_k', ?, 'workout:2026-12-08:t', 'workout', '2026-12-08', 1, '2026-12-08')`).bind(U, U).run();
    await L.respond(db, U, { id: "r_k" }, "accept");
    await L.evaluateOpen(db, await snapAt("2026-12-08T19:00:00Z"));
    expect((await rec("water:2026-12-08:t"))!.status).toBe("suggested"); // still the same day: no verdict yet
    await L.evaluateOpen(db, await snapAt("2026-12-09T08:00:00Z"));
    expect(await rec("water:2026-12-08:t")).toMatchObject({ status: "ignored", outcome: "not_followed" });
    expect(await rec("workout:2026-12-08:t")).toMatchObject({ status: "missed", outcome: "not_followed" });
  });

  it("adapts: two rejections in 14 days pause the topic; rarely followed topics are never pushed", () => {
    const base = { total: 0, measured: 0, followed: 0, accepted: 0, rejected: 0, rejected14: 0, lastRejected: null };
    const st = L.adapt(
      [
        { ...base, topic: "water", total: 3, rejected: 2, rejected14: 2, lastRejected: "2026-12-08" },
        { ...base, topic: "weigh_in", total: 5, measured: 5, followed: 1 },
        { ...base, topic: "protein", total: 4, measured: 4, followed: 0, accepted: 2 },
        { ...base, topic: "workout", total: 4, measured: 4, followed: 4 },
      ],
      "2026-12-10"
    );
    expect(st.paused).toEqual(["water"]);
    expect(st.pushOff).toEqual(["weigh_in", "protein"]);
    expect(st.focus).toBe("weigh_in");
    expect(L.adapt([{ ...base, topic: "water", rejected: 2, rejected14: 2, lastRejected: "2026-12-01" }], "2026-12-10").paused).toEqual([]); // 7 days passed
  });

  it("a paused topic produces no message at all", async () => {
    for (const [id, d] of [["rj1", "2026-12-09"], ["rj2", "2026-12-10"]])
      await db.prepare(`INSERT INTO coach_recommendations (id, user_id, event_id, topic, local_date, due_date, status, responded_at, outcome) VALUES (?, ?, ?, 'protein', ?, ?, 'rejected', ?, 'not_followed')`).bind(id, U, `protein:x${id}`, d, d, `${d} 10:00:00`).run();
    await meal("2026-12-11", 20, 400, "m11");
    const rep = await runForUser(db, tickUser, new Date("2026-12-11T14:00:00Z"), false);
    expect(rep.skipped).toContainEqual({ key: "protein:2026-12-11", reason: "learned_paused" });
    expect(await rec("protein:2026-12-11")).toBeNull();
  });

  it("finds a sleep pattern only with enough days on both sides", () => {
    const day = (sleep: number, ok: boolean, trained = false) => ({ date: "x", sleep, energy: null, proteinOk: ok, trained });
    const p = L.findPatterns([day(5, false), day(5, false), day(5.5, true), day(8, true), day(7.5, true), day(7, true)]);
    expect(p.map((x) => x.id)).toEqual(["sleep_protein"]);
    expect(L.findPatterns([day(5, false), day(8, true)])).toEqual([]);
  });
});

describe("Push opened", () => {
  it("records the first tap of the owner only, and marks the coach message read", async () => {
    await db.prepare(`INSERT INTO notifications (id, user_id, kind, title, body, url, dedupe_key, status) VALUES ('ntf1', ?, 'nudge', 't', 'b', '/', 'nolog:2026-12-12', 'SENT')`).bind(U).run();
    await db.prepare(`INSERT INTO coach_messages (id, user_id, role, kind, body, dedupe_key) VALUES ('cmo', ?, 'coach', 'nudge', 'b', 'nolog:2026-12-12')`).bind(U).run();
    expect(await markPushOpened(db, "usr_other", "ntf1")).toBe(false);
    expect(await markPushOpened(db, U, "ntf1")).toBe(true);
    expect(await markPushOpened(db, U, "ntf1")).toBe(false);
    expect((await db.prepare(`SELECT read_at FROM coach_messages WHERE id = 'cmo'`).first<{ read_at: string | null }>())!.read_at).not.toBeNull();
  });

  it("the 14-day report counts it and never claims a result before day 14", async () => {
    const { deliveryReport, observationProgress } = await import("@/lib/coach/delivery-report");
    const rows = await deliveryReport(db, "2026-01-01");
    expect(rows.reduce((a, d) => a + d.pushOpened, 0)).toBe(1);
    expect(observationProgress("2026-12-07")).toMatchObject({ elapsed: 1, complete: false });
    expect(observationProgress("2026-12-20").complete).toBe(false);
    expect(observationProgress("2026-12-21").complete).toBe(true);
  });
});
