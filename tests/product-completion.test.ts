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
    // Logged on 3 earlier days (2 meals each), so the coach treats the user as an active logger.
    // Protein was low (100 of 160 g) on those days: a TREND, so the decision layer speaks. A single low day
    // after on-target days is now deliberately silent (hybrid-coach acceptance test 4).
    for (const d of ["2026-12-04", "2026-12-05", "2026-12-06"]) {
      await meal(d, 50, 1000, `m${d}`);
      await meal(d, 50, 1000, `m${d}b`);
    }
    // Two meals today (a total the coach can rely on): 30 g protein, 500 kcal.
    await meal("2026-12-08", 15, 250, "m8");
    await meal("2026-12-08", 15, 250, "m8a");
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

describe("branded products (barcode)", () => {
  it("stores brand, pack size and the source's update date for the scanning user only", async () => {
    const { lookupBarcode, productInfo } = await import("@/lib/repo/foods");
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ status: 1, product: { product_name_he: "יוגורט חלבון", brands: "יופלה,Yoplait", quantity: "200 גרם", last_modified_t: 1733000000, serving_quantity: 200, nutriments: { "energy-kcal_100g": 70, proteins_100g: 10, carbohydrates_100g: 5, fat_100g: 1 } } }), { status: 200 })) as typeof fetch;
    try {
      const f = await lookupBarcode(db, U, "7290000066318");
      expect(f?.name).toBe("יוגורט חלבון (יופלה)");
      expect(await productInfo(db, U, f!.id)).toEqual({ brand: "יופלה", packageSize: "200 גרם", updatedAt: "2024-11-30", source: "OFF" });
      expect((await productInfo(db, "usr_other", f!.id)).brand).toBeNull(); // another user never sees this cached scan
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("Ministry of Health recipes — only from an exact mapping, all or nothing", () => {
  // @ts-ignore — plain .mjs script
  const load = () => import("../scripts/moh-import.mjs");
  const known = new Set(["2001", "2002", "2003", "3001"]);
  // Hebrew column names, as the real table may have them — mapped by their exact names, never recognised by guessing.
  const header = ["_id", "קוד מתכון", "קוד רכיב", "משקל בגרמים", "שם רכיב"];
  const mapping = { resourceId: "r1", columns: { recipe: "קוד מתכון", ingredient: "קוד רכיב", grams: "משקל בגרמים", ingredientName: "שם רכיב" } };
  const rows = [
    { _id: 1, "קוד מתכון": 3001, "קוד רכיב": 2001, "משקל בגרמים": 100, "שם רכיב": "ביצה" },
    { _id: 2, "קוד מתכון": 3001, "קוד רכיב": 2002, "משקל בגרמים": 200, "שם רכיב": "רסק" },
    { _id: 3, "קוד מתכון": 3001, "קוד רכיב": 2003, "משקל בגרמים": 15, "שם רכיב": "שמן" },
  ];

  it("imports by the exact (Hebrew) column names and shows the composition of the dish", async () => {
    const { buildRecipesFromMapping, recordsTable } = await load();
    await db.prepare(`INSERT INTO food_items (id, name, calories_per_100, protein_per_100, carbs_per_100, fat_per_100, source, verified, source_ref) VALUES
      ('moh_3001','שקשוקה ביתית',110,6,5,8,'MOH',1,'3001'), ('moh_2001','ביצה',143,12.6,0.7,9.5,'MOH',1,'2001'), ('moh_2002','רסק עגבניות',80,4,15,0.5,'MOH',1,'2002'), ('moh_2003','שמן זית',884,0,0,100,'MOH',1,'2003')`).run();
    const r = buildRecipesFromMapping(recordsTable(header, rows), mapping, known);
    expect(r.error).toBeNull();
    expect(r).toMatchObject({ recipes: 1, ingredients: 3, linked: 1 });
    expect(r.statements.every((x: string) => x.startsWith("INSERT OR IGNORE"))).toBe(true);
    for (const x of r.statements) await db.prepare(x).run();
    for (const x of r.statements) await db.prepare(x).run(); // a re-run adds nothing
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM food_recipe_ingredients`).first<{ n: number }>())!.n).toBe(3);
    const { recipeForFood } = await import("@/lib/repo/foods");
    const v = await recipeForFood(db, "moh_3001");
    expect(v?.totalG).toBe(315);
    expect(v?.ingredients.map((i) => i.name)).toEqual(["רסק עגבניות", "ביצה", "שמן זית"]);
  });

  it("never guesses: no mapping, a missing column, or two quantity columns → nothing", async () => {
    const { buildRecipesFromMapping, recordsTable } = await load();
    const t = recordsTable(header, rows);
    expect(buildRecipesFromMapping(t, null, known).error).toMatch(/no "recipe"/);
    expect(buildRecipesFromMapping(t, { columns: { ...mapping.columns, recipe: "mmitzrach" } }, known).error).toMatch(/not in the table/);
    expect(buildRecipesFromMapping(t, { columns: { ...mapping.columns, share: "אחוז" } }, known).error).toMatch(/exactly one/);
  });

  it("all or nothing: one invalid row or one unknown ingredient refuses the whole import", async () => {
    const { buildRecipesFromMapping, recordsTable } = await load();
    const bad = buildRecipesFromMapping(recordsTable(header, [...rows, { _id: 4, "קוד מתכון": 3001, "קוד רכיב": 2002, "משקל בגרמים": -5, "שם רכיב": "x" }]), mapping, known);
    expect(bad.statements).toEqual([]);
    expect(bad.error).toMatch(/1 invalid row.*row(s)? 4/);
    const foreign = buildRecipesFromMapping(recordsTable(header, [...rows, { _id: 5, "קוד מתכון": 3001, "קוד רכיב": 9999, "משקל בגרמים": 5, "שם רכיב": "?" }]), mapping, known);
    expect(foreign.statements).toEqual([]);
    expect(foreign.error).toMatch(/not Tzameret foods.*9999/);
  });

  it("percentages become shares when the mapping says so", async () => {
    const { buildRecipesFromMapping, recordsTable } = await load();
    const t = recordsTable(["קוד מתכון", "קוד רכיב", "אחוז"], [{ "קוד מתכון": 4001, "קוד רכיב": 2001, "אחוז": 40 }, { "קוד מתכון": 4001, "קוד רכיב": 2002, "אחוז": 60 }]);
    const r = buildRecipesFromMapping(t, { columns: { recipe: "קוד מתכון", ingredient: "קוד רכיב", share: "אחוז" }, sharePercent: true }, known);
    expect(r.error).toBeNull();
    expect(r.statements.join("\n")).toContain("0.4);");
  });
});

describe("recipes structure inspection (read-only)", () => {
  it("reports the real column names of the local copy, Hebrew included, without importing", async () => {
    // @ts-ignore — plain .mjs script
    const { inspectLocal, reportText } = await import("../scripts/moh-recipes-inspect.mjs");
    const home = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "fp-home-"));
    const dir = path.join(home, "FitPilot-licenses", "moh-tzameret-2026-12-07");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "recipes-abc.json"), JSON.stringify({ total: 2, fields: [{ id: "קוד מתכון", type: "int" }, { id: "קוד רכיב", type: "int" }, { id: "משקל", type: "numeric" }], records: [{ "קוד מתכון": 1, "קוד רכיב": 2, "משקל": 3 }] }));
    const before = fs.readFileSync(path.join(dir, "recipes-abc.json"), "utf8");
    const local = inspectLocal(home);
    expect(local[0].fields.map((f: { id: string }) => f.id)).toEqual(["קוד מתכון", "קוד רכיב", "משקל"]);
    const text = reportText(null, "offline", local);
    expect(text).toContain("קוד מתכון:int | קוד רכיב:int | משקל:numeric");
    expect(text).toContain("לא יובא דבר");
    expect(fs.readFileSync(path.join(dir, "recipes-abc.json"), "utf8")).toBe(before); // the local copy is never changed
  });
});

const D = await import("@/lib/coach/delivery-prefs");
const T = await import("@/lib/time");
describe("scheduled PULL delivery (FitPilot is the source of truth)", () => {
  const P = "usr_pull";
  const hmShift = (min: number) => { const m = (T.localMinutes(new Date(), "Asia/Jerusalem") + min + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
  let key = "";
  // Each call here stands for a SEPARATE scheduled run (hours apart in reality). Since 0016 every pending item is
  // claimed for 15 minutes by the run that received it, so we let earlier, unreported claims expire first —
  // exactly what happens between two real pull times. (Overlapping runs are covered in dedupe-concurrency.test.ts.)
  const pull = async () => {
    await db.prepare(`UPDATE delivery_claims SET lease_until = '2000-01-01T00:00:00.000Z' WHERE status = 'claimed' AND channel = 'assistant'`).run();
    const r = await call("get_delivery_preferences", key);
    if (r.status !== 200) console.log("DEBUG", r.status, await r.clone().text());
    expect(r.status).toBe(200);
    return ((await r.json()) as { data: Record<string, any> }).data;
  };
  beforeAll(async () => {
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'pull@test', 'x')`).bind(P).run();
    await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at) VALUES (?, datetime('now'))`).bind(P).run();
    await db.prepare(`INSERT OR IGNORE INTO user_settings (user_id) VALUES (?)`).bind(P).run();
    await db.prepare(`UPDATE user_settings SET quiet_hours_start = ?, quiet_hours_end = ? WHERE user_id = ?`).bind(hmShift(120), hmShift(180), P).run(); // quiet later today, not now
    for (const [i, k] of ["protein:pull-1", "water:pull-2", "nolog:pull-3", "workout:pull-4"].entries())
      await db.prepare(`INSERT INTO coach_messages (id, user_id, role, kind, body, dedupe_key) VALUES (?, ?, 'coach', 'nudge', ?, ?)`).bind(`cmp${i}`, P, `כותרת ${i}\nגוף`, k).run();
    const tok = await createToken(db, P, "Any assistant", ["read:coach", "report:delivery"], 30);
    if (!tok.ok) throw new Error("token");
    key = tok.token;
  });

  it("defaults: 10:30, 13:45, 20:45 in Asia/Jerusalem, up to 3 per pull — read from FitPilot, not from the assistant", async () => {
    const d = await pull();
    expect(d.pullTimes).toEqual(["10:30", "13:45", "20:45"]);
    expect(d.timezone).toBe("Asia/Jerusalem");
    expect(d.maxPerPull).toBe(3);
    expect(d.deliverNow).toBe(true);
    expect(d.pending).toHaveLength(3);
    expect(d.pendingTotal).toBe(4);
    expect(d.pending[0]).toMatchObject({ eventId: expect.any(String), topic: expect.any(String) });
    expect(String(d.pending[0].expiresAt)).toContain("T23:59");
    expect(d.protocol.join(" ")).toMatch(/ONLY|SUCCESSFUL/);
  });

  it("changing the schedule in FitPilot changes what every assistant reads", async () => {
    await D.writeDeliveryPrefs(db, P, { pullTimes: ["21:00", "09:15"], maxPerPull: 2 });
    const d = await pull();
    expect(d.pullTimes).toEqual(["09:15", "21:00"]);
    expect(d.pending).toHaveLength(2);
    await D.writeDeliveryPrefs(db, P, { pullTimes: D.DEFAULT_PULL_TIMES, maxPerPull: 3 });
    expect(() => D.deliveryPrefsSchema.parse({ ...D.DEFAULT_PREFS, pullTimes: ["25:00"] })).toThrow();
  });

  it("only a successful send is reported; an unreported (failed) send is offered again; reporting twice is harmless", async () => {
    const first = await pull();
    const sent = first.pending[0];
    // send of pending[1] "failed" → not reported
    expect((await call("report_delivery", key, { method: "POST", body: { topic: sent.topic, eventId: sent.eventId } })).status).toBe(201);
    expect((await call("report_delivery", key, { method: "POST", body: { topic: sent.topic, eventId: sent.eventId } })).status).toBe(201); // retry after a lost answer
    const second = await pull();
    const ids = second.pending.map((m: { eventId: string }) => m.eventId);
    expect(ids).not.toContain(sent.eventId);
    expect(ids).toContain(first.pending[1].eventId);
    expect(second.deliveredTodayEventIds).toContain(sent.eventId);
  });

  it("quiet hours (the existing setting) → deliverNow false and nothing to send", async () => {
    await db.prepare(`UPDATE user_settings SET quiet_hours_start = ?, quiet_hours_end = ? WHERE user_id = ?`).bind(hmShift(-30), hmShift(30), P).run();
    const d = await pull();
    expect(d.quietNow).toBe(true);
    expect(d.deliverNow).toBe(false);
    expect(d.pending).toEqual([]);
    expect(d.pendingTotal).toBeGreaterThan(0);
    await db.prepare(`UPDATE user_settings SET quiet_hours_start = ?, quiet_hours_end = ? WHERE user_id = ?`).bind(hmShift(120), hmShift(180), P).run();
  });

  it("a quiet-day exception and switching delivery off both stop sending", async () => {
    const today = T.localDate(new Date(), "Asia/Jerusalem");
    await D.writeDeliveryPrefs(db, P, { quietExceptions: [{ date: today, allDay: true }] });
    expect((await pull()).deliverNow).toBe(false);
    await D.writeDeliveryPrefs(db, P, { quietExceptions: [], enabled: false });
    expect((await pull()).deliverNow).toBe(false);
    await D.writeDeliveryPrefs(db, P, { enabled: true });
    expect((await pull()).deliverNow).toBe(true);
  });

  it("next pull and safe parsing", () => {
    const p = D.parsePrefs(null);
    const at = (iso: string) => D.nextPull(new Date(iso), "Asia/Jerusalem", p);
    expect(at("2026-12-07T08:00:00Z")).toEqual({ date: "2026-12-07", time: "10:30" }); // 10:00 local
    expect(at("2026-12-07T12:00:00Z")).toEqual({ date: "2026-12-07", time: "20:45" }); // 14:00 local
    expect(at("2026-12-07T19:00:00Z")).toEqual({ date: "2026-12-08", time: "10:30" }); // 21:00 local
    expect(D.parsePrefs("{broken")).toEqual(D.DEFAULT_PREFS);
    expect(D.parsePrefs(JSON.stringify({ pullTimes: ["13:45", "10:30", "10:30"] })).pullTimes).toEqual(["10:30", "13:45"]);
  });
});
