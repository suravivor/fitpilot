// Thursday fixes (2026-12-24) on a real local D1 with ALL migrations 0001–0018:
// 1 chat confirmation / self-report saves (+ undo), 2 the proposal's own date on approval, 3 the proposal's meal
// slot (aliases, Hebrew, inferred from report time, user override), 4 duplicates (variants, pending siblings,
// re-check at approval, replace / merge / add), 6 assistant name + Hebrew labels, photo portion scaling.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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

const P = await import("@/lib/connect/proposals");
const { similarNames, similarEntries } = await import("@/lib/food/duplicates");
const { createToken } = await import("@/lib/connect/tokens");
const { handleTool } = await import("@/lib/connect/dispatch");
const pairing = await import("@/lib/connect/pairing");
const decideRoute = await import("@/app/api/connect/manage/proposals/[id]/route");
const { portionFrom, scaleDetected } = await import("@/lib/food/portion");
const { STATUS, SAVE_MODE, statusLine } = await import("@/components/connect/ProposalPreview");
const { ApprovalCard, targetMeals } = await import("@/components/connect/ApprovalCard");

let mf: Miniflare;
const ORIGIN = "https://app.test";
const TZ = "Asia/Jerusalem";
let seq = 0;
const uid = () => `usr_thu_${++seq}`;
const crid = (s: string) => `${s}-${Math.random().toString(36).slice(2, 12)}`;
const actor = (userId: string) => ({ userId, tz: TZ, locale: "he" as const });
const manualItem = (name: string, calories: number, extra: Record<string, unknown> = {}) => ({
  name,
  grams: 200,
  origin: "reported",
  manual: { calories, protein: 20, carbs: 50, fat: 10 },
  ...extra,
});
/** Jerusalem is UTC+2 in December. */
const at = (localIso: string) => new Date(new Date(`${localIso}+02:00`).getTime());

async function newUser() {
  const id = uid();
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')`).bind(id, `${id}@test`).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), ?)`).bind(id, TZ).run();
  const t = await createToken(db, id, "Instinct", ["read:today", "propose:meal", "propose:water", "propose:weight", "propose:workout", "report:delivery"], 30);
  if (!t.ok) throw new Error("token");
  return { id, tokenId: t.id, key: t.token };
}
const meals = async (userId: string) =>
  (await db.prepare(`SELECT id, local_date, meal_slot, (SELECT COUNT(*) FROM meal_items i WHERE i.meal_id = m.id) AS n, (SELECT COALESCE(SUM(calories_kcal),0) FROM meal_items i WHERE i.meal_id = m.id) AS kcal FROM meals m WHERE user_id = ? ORDER BY logged_at`).bind(userId).all<any>()).results ?? [];
const row = (id: string) => db.prepare(`SELECT * FROM assistant_proposals WHERE id = ?`).bind(id).first<any>();
const create = async (u: { id: string; tokenId: string }, kind: any, input: any, now = new Date()): Promise<any> => {
  const out = await P.createProposal(db, actor(u.id), u.tokenId, kind, P.proposalSchemas[kind as "meal"].parse(input) as any, now);
  if (out.kind === "conflict") throw new Error("conflict");
  return out.row;
};

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
}, 60_000);
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  await mf?.dispose();
});

describe("2. approval of a proposal from another day is logged on the proposal's date", () => {
  it("meal, water, weight and workout proposed yesterday evening and approved this morning stay on yesterday", async () => {
    const u = await newUser();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2026-12-23T20:30:00"));
    const meal = await create(u, "meal", { clientRequestId: crid("d-meal"), mealSlot: "dinner", items: [manualItem("שקשוקה", 450)] });
    const water = await create(u, "water", { clientRequestId: crid("d-water"), ml: 500, confirmedInChat: false }, new Date());
    // water is self-reported → saved at once, on the 23rd (proposal time); re-check below
    const weight = await create(u, "weight", { clientRequestId: crid("d-weight"), kg: 81.2 });
    const workout = await create(u, "workout", { clientRequestId: crid("d-wo"), name: "A — חזה וגב", durationMinutes: 50 });
    vi.setSystemTime(at("2026-12-24T08:10:00"));
    for (const p of [meal, workout]) expect((await P.decideProposal(db, actor(u.id), p.id, "approve")).ok).toBe(true);
    expect((await meals(u.id)).map((m) => m.local_date)).toEqual(["2026-12-23"]);
    const wo = await db.prepare(`SELECT COALESCE(local_date, substr(started_at,1,10)) AS d FROM workouts WHERE user_id = ?`).bind(u.id).first<any>();
    expect(wo.d).toBe("2026-12-23");
    expect((await row(water.id)).status).toBe("auto_saved");
    expect((await db.prepare(`SELECT local_date, water_ml FROM habit_logs WHERE user_id = ?`).bind(u.id).first<any>())).toEqual({ local_date: "2026-12-23", water_ml: 500 });
    expect((await row(weight.id)).status).toBe("auto_saved");
    expect((await db.prepare(`SELECT substr(measured_at,1,10) AS d FROM weight_entries WHERE user_id = ?`).bind(u.id).first<any>()).d).toBe("2026-12-23");
  });

  it("an OLD pending proposal (created before this fix, preview has a date) is also logged on that date", async () => {
    const u = await newUser();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2026-12-22T23:30:00"));
    const p = await create(u, "meal", { clientRequestId: crid("old"), mealSlot: "lunch", items: [manualItem("פסטה", 600)] });
    // simulate the pre-fix preview shape (no mealSlotInferred field)
    const pv = JSON.parse(p.preview);
    delete pv.mealSlotInferred;
    await db.prepare(`UPDATE assistant_proposals SET preview = ? WHERE id = ?`).bind(JSON.stringify(pv), p.id).run();
    vi.setSystemTime(at("2026-12-23T09:00:00")); // next day, within the 24 h validity
    expect((await P.decideProposal(db, actor(u.id), p.id, "approve")).ok).toBe(true);
    expect((await meals(u.id))[0]).toMatchObject({ local_date: "2026-12-22", meal_slot: "lunch" });
  });
});

describe("3. the proposal's meal slot is kept on approval and shown", () => {
  it("assistant's slot under another key ('slot') and in Hebrew ('ארוחת צהריים') → lunch, approved in the evening", async () => {
    const u = await newUser();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2026-12-24T12:40:00"));
    const a = await create(u, "meal", { clientRequestId: crid("s1"), slot: "lunch", items: [manualItem("סלט טונה", 380)] });
    const b = await create(u, "meal", { clientRequestId: crid("s2"), mealSlot: "ארוחת צהריים", items: [manualItem("אורז ועוף", 650)] });
    expect(JSON.parse(a.preview).mealSlot).toBe("lunch");
    expect(JSON.parse(b.preview).mealSlot).toBe("lunch");
    vi.setSystemTime(at("2026-12-24T21:30:00"));
    await P.decideProposal(db, actor(u.id), a.id, "approve");
    await P.decideProposal(db, actor(u.id), b.id, "approve", new Date(), { resolution: "add" });
    expect((await meals(u.id)).map((m) => m.meal_slot)).toEqual(["lunch", "lunch"]);
  });

  it("no slot at all → inferred from the time the meal was REPORTED (not approval), and marked as inferred", async () => {
    const u = await newUser();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at("2026-12-24T08:15:00"));
    const p = await create(u, "meal", { clientRequestId: crid("s3"), items: [manualItem("יוגורט וגרנולה", 320)] });
    expect(JSON.parse(p.preview)).toMatchObject({ mealSlot: "breakfast", mealSlotInferred: true });
    vi.setSystemTime(at("2026-12-24T20:00:00"));
    await P.decideProposal(db, actor(u.id), p.id, "approve");
    expect((await meals(u.id))[0].meal_slot).toBe("breakfast");
  });

  it("the user can correct the slot on the approval screen", async () => {
    const u = await newUser();
    const p = await create(u, "meal", { clientRequestId: crid("s4"), mealSlot: "dinner", items: [manualItem("תפוח", 80)] });
    await P.decideProposal(db, actor(u.id), p.id, "approve", new Date(), { mealSlot: "snack" });
    expect((await meals(u.id))[0].meal_slot).toBe("snack");
  });

  it("an unknown slot value is still rejected (not silently filed)", () => {
    expect(() => P.proposalSchemas.meal.parse({ clientRequestId: crid("s5"), mealSlot: "brunch", items: [manualItem("x", 1)] })).toThrow();
    expect(P.normalizeSlot("ערב")).toBe("dinner");
    expect(P.normalizeSlot(" Supper ")).toBe("dinner");
    expect(P.normalizeSlot("נשנוש")).toBe("snack");
  });
});

describe("4. duplicates: variants, pending siblings, re-check at approval, replace / merge / add", () => {
  it("name similarity catches dish variants, not unrelated food", () => {
    expect(similarNames("בגט טונה", "בגט עם טונה וביצה")).toBe(true);
    expect(similarNames("Baguette sandwich", "baguette with tuna")).toBe(true);
    expect(similarNames("חזה עוף בגריל", "חזה עוף")).toBe(true);
    expect(similarNames("חזה עוף", "סלט ירקות")).toBe(false);
    expect(similarNames("קפה", "קפה")).toBe(true);
    expect(similarEntries([{ name: "בגט חביתה" }], [{ id: "m1", meal_slot: "lunch", items: [{ food_item_id: null, food_name: "בגט טונה", quantity: 1, calories_kcal: 520 }] }], "dinner")).toEqual([]);
  });

  it("real case: two baguette versions (520 + 300) — the second is caught even though both were proposed before approval", async () => {
    const u = await newUser();
    const p1 = await create(u, "meal", { clientRequestId: crid("b1"), mealSlot: "lunch", items: [manualItem("בגט טונה", 520)] });
    const p2 = await create(u, "meal", { clientRequestId: crid("b2"), mealSlot: "lunch", items: [manualItem("בגט עם טונה וביצה", 300)] });
    expect(JSON.parse(p2.duplicates)).toEqual([expect.objectContaining({ type: "pending_proposal", proposalId: p1.id })]);
    expect((await P.decideProposal(db, actor(u.id), p1.id, "approve")).ok).toBe(true);
    const r = await P.decideProposal(db, actor(u.id), p2.id, "approve");
    expect(r.ok).toBe(false);
    if (r.ok || r.code !== "DUPLICATE") throw new Error("expected DUPLICATE");
    const mealId = (await meals(u.id))[0].id;
    expect(r.duplicates[0]).toMatchObject({ type: "meal", mealId, calories: 520 });
    expect((await row(p2.id)).status).toBe("pending"); // handed back, nothing written
    expect(await meals(u.id)).toHaveLength(1);
  });

  it("replace → only the new version remains (300 kcal)", async () => {
    const u = await newUser();
    const p1 = await create(u, "meal", { clientRequestId: crid("r1"), mealSlot: "lunch", items: [manualItem("בגט טונה", 520)] });
    await P.decideProposal(db, actor(u.id), p1.id, "approve");
    const old = (await meals(u.id))[0].id;
    const p2 = await create(u, "meal", { clientRequestId: crid("r2"), mealSlot: "lunch", items: [manualItem("בגט טונה קטן", 300)] });
    expect((await P.decideProposal(db, actor(u.id), p2.id, "approve", new Date(), { resolution: "replace", targetMealId: old })).ok).toBe(true);
    const m = await meals(u.id);
    expect(m).toHaveLength(1);
    expect(m[0].kcal).toBe(300);
    expect(m[0].id).not.toBe(old);
  });

  it("merge → one meal with both items; add → two meals; a wrong target is refused", async () => {
    const u = await newUser();
    const p1 = await create(u, "meal", { clientRequestId: crid("m1"), mealSlot: "dinner", items: [manualItem("פיצה", 700)] });
    await P.decideProposal(db, actor(u.id), p1.id, "approve");
    const target = (await meals(u.id))[0].id;
    const p2 = await create(u, "meal", { clientRequestId: crid("m2"), mealSlot: "dinner", items: [manualItem("פיצה משולש נוסף", 250)] });
    expect(await P.decideProposal(db, actor(u.id), p2.id, "approve", new Date(), { resolution: "merge", targetMealId: "meal_not_mine" })).toEqual({ ok: false, code: "BAD_TARGET" });
    expect((await P.decideProposal(db, actor(u.id), p2.id, "approve", new Date(), { resolution: "merge", targetMealId: target })).ok).toBe(true);
    let m = await meals(u.id);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ id: target, n: 2, kcal: 950 });
    const p3 = await create(u, "meal", { clientRequestId: crid("m3"), mealSlot: "dinner", items: [manualItem("פיצה", 700)] });
    expect((await P.decideProposal(db, actor(u.id), p3.id, "approve", new Date(), { resolution: "add" })).ok).toBe(true);
    m = await meals(u.id);
    expect(m).toHaveLength(2);
  });

  it("same dish in a different slot is not a duplicate", async () => {
    const u = await newUser();
    const p1 = await create(u, "meal", { clientRequestId: crid("x1"), mealSlot: "breakfast", items: [manualItem("חביתה", 250)] });
    await P.decideProposal(db, actor(u.id), p1.id, "approve");
    const p2 = await create(u, "meal", { clientRequestId: crid("x2"), mealSlot: "dinner", items: [manualItem("חביתה", 250)] });
    expect(JSON.parse(p2.duplicates)).toEqual([]);
    expect((await P.decideProposal(db, actor(u.id), p2.id, "approve")).ok).toBe(true);
  });
});

describe("1. chat confirmation and self-reports are saved at once (and can be undone)", () => {
  it("water and a normal weigh-in (+waist) are saved as the user's own report", async () => {
    const u = await newUser();
    const w = await create(u, "water", { clientRequestId: crid("w"), ml: 300 });
    expect(P.publicProposal(w)).toMatchObject({ status: "auto_saved", saved: true, saveMode: "self_reported", canUndo: true });
    const kg = await create(u, "weight", { clientRequestId: crid("kg"), kg: 80, waistCm: 88 });
    expect(P.publicProposal(kg)).toMatchObject({ status: "auto_saved", saveMode: "self_reported" });
    expect((await db.prepare(`SELECT COUNT(*) n FROM body_measurements WHERE user_id = ? AND measurement_type='waist'`).bind(u.id).first<any>()).n).toBe(1);
  });

  it("a weight jump over 3 kg waits for the app (possible typo)", async () => {
    const u = await newUser();
    await create(u, "weight", { clientRequestId: crid("kg1"), kg: 80, date: "2026-12-20" });
    const jump = await create(u, "weight", { clientRequestId: crid("kg2"), kg: 85 });
    expect(jump.status).toBe("pending");
  });

  it("meal confirmed in chat → saved (chat_confirmed); not confirmed → pending", async () => {
    const u = await newUser();
    const ok = await create(u, "meal", { clientRequestId: crid("c1"), mealSlot: "lunch", confirmedInChat: true, items: [manualItem("סלט קינואה", 420)] });
    expect(P.publicProposal(ok)).toMatchObject({ status: "auto_saved", saveMode: "chat_confirmed" });
    expect((await meals(u.id))[0]).toMatchObject({ meal_slot: "lunch", kcal: 420 });
    const not = await create(u, "meal", { clientRequestId: crid("c2"), mealSlot: "dinner", items: [manualItem("מרק", 200)] });
    expect(not.status).toBe("pending");
  });

  it("uncertain photo estimate still needs the app, even when confirmed in chat; a HIGH-confidence one does not", async () => {
    const u = await newUser();
    const low = await create(u, "meal", { clientRequestId: crid("ph1"), mealSlot: "dinner", confirmedInChat: true, items: [manualItem("פסטה ברוטב", 650, { origin: "photo_estimate", confidence: "MEDIUM" })] });
    expect(low.status).toBe("pending");
    const high = await create(u, "meal", { clientRequestId: crid("ph2"), mealSlot: "breakfast", confirmedInChat: true, items: [manualItem("בננה", 105, { origin: "photo_estimate", confidence: "HIGH" })] });
    expect(high.status).toBe("auto_saved");
  });

  it("confirmed in chat but a similar meal is already logged → waits for replace / merge / add", async () => {
    const u = await newUser();
    await create(u, "meal", { clientRequestId: crid("dd1"), mealSlot: "lunch", confirmedInChat: true, items: [manualItem("בגט טונה", 520)] });
    const second = await create(u, "meal", { clientRequestId: crid("dd2"), mealSlot: "lunch", confirmedInChat: true, items: [manualItem("בגט עם טונה", 300)] });
    expect(second.status).toBe("pending");
    expect(JSON.parse(second.duplicates)[0]).toMatchObject({ type: "meal", calories: 520 });
  });

  it("workout confirmed in chat → saved", async () => {
    const u = await newUser();
    const w = await create(u, "workout", { clientRequestId: crid("wo"), name: "B — רגליים", durationMinutes: 45, confirmedInChat: true });
    expect(P.publicProposal(w).saveMode).toBe("chat_confirmed");
  });

  it("the assistant is told what happened (dispatch): saved vs pending, approvalRequired", async () => {
    const u = await newUser();
    const call = (tool: string, body: unknown) =>
      handleTool(new Request(`${ORIGIN}/api/connect/v1/tools/${tool}`, { method: "POST", headers: { authorization: `Bearer ${u.key}`, "content-type": "application/json" }, body: JSON.stringify(body) }), tool);
    const saved = (await (await call("propose_meal", { clientRequestId: crid("api1"), meal_slot: "ערב", confirmedInChat: true, items: [manualItem("סלמון", 400)] })).json()) as any;
    expect(saved).toMatchObject({ approvalRequired: false, proposal: { saveMode: "chat_confirmed", preview: { mealSlot: "dinner" } } });
    expect(saved.message).toMatch(/confirmed these values in the chat/);
    const pending = (await (await call("propose_meal", { clientRequestId: crid("api2"), mealSlot: "dinner", items: [manualItem("סלט", 150)] })).json()) as any;
    expect(pending).toMatchObject({ approvalRequired: true });
    const audit = await db.prepare(`SELECT detail FROM assistant_actions WHERE token_id = ? AND kind = 'propose' ORDER BY created_at`).bind(u.tokenId).all<any>();
    expect(audit.results!.map((r: any) => r.detail)).toEqual(["meal chat_confirmed", "meal pending"]);
  });

  it("undo: meal deleted, water subtracted, weight+waist removed, workout deleted; a second undo is refused", async () => {
    const u = await newUser();
    const m = await create(u, "meal", { clientRequestId: crid("u1"), mealSlot: "lunch", confirmedInChat: true, items: [manualItem("חומוס", 500)] });
    const w = await create(u, "water", { clientRequestId: crid("u2"), ml: 400 });
    const kg = await create(u, "weight", { clientRequestId: crid("u3"), kg: 79, waistCm: 87 });
    const wo = await create(u, "workout", { clientRequestId: crid("u4"), name: "C", durationMinutes: 30, confirmedInChat: true });
    for (const p of [m, w, kg, wo]) expect((await P.undoProposal(db, actor(u.id), p.id)).ok).toBe(true);
    expect(await meals(u.id)).toHaveLength(0);
    expect((await db.prepare(`SELECT water_ml FROM habit_logs WHERE user_id = ?`).bind(u.id).first<any>()).water_ml).toBe(0);
    expect((await db.prepare(`SELECT COUNT(*) n FROM weight_entries WHERE user_id = ?`).bind(u.id).first<any>()).n).toBe(0);
    expect((await db.prepare(`SELECT COUNT(*) n FROM body_measurements WHERE user_id = ?`).bind(u.id).first<any>()).n).toBe(0);
    expect((await db.prepare(`SELECT COUNT(*) n FROM workouts WHERE user_id = ?`).bind(u.id).first<any>()).n).toBe(0);
    expect(await P.undoProposal(db, actor(u.id), w.id)).toEqual({ ok: false, code: "ALREADY_UNDONE" });
    expect(P.publicProposal((await row(m.id))!)).toMatchObject({ status: "undone", saved: false, canUndo: false });
  });

  it("undo is atomic: two parallel undos of water subtract once", async () => {
    const u = await newUser();
    await create(u, "water", { clientRequestId: crid("pw1"), ml: 1000 });
    const w = await create(u, "water", { clientRequestId: crid("pw2"), ml: 300 });
    const rs = await Promise.all([P.undoProposal(db, actor(u.id), w.id), P.undoProposal(db, actor(u.id), w.id)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect((await db.prepare(`SELECT water_ml FROM habit_logs WHERE user_id = ?`).bind(u.id).first<any>()).water_ml).toBe(1000);
  });

  it("undo after merge removes only the merged items; undo after replace says the old one is not restored", async () => {
    const u = await newUser();
    const a = await create(u, "meal", { clientRequestId: crid("um1"), mealSlot: "dinner", confirmedInChat: true, items: [manualItem("שניצל", 600)] });
    const target = a.result_entity_id;
    const b = await create(u, "meal", { clientRequestId: crid("um2"), mealSlot: "dinner", items: [manualItem("שניצל ופירה", 400)] });
    await P.decideProposal(db, actor(u.id), b.id, "approve", new Date(), { resolution: "merge", targetMealId: target });
    expect((await P.undoProposal(db, actor(u.id), b.id)).ok).toBe(true);
    expect(await meals(u.id)).toEqual([expect.objectContaining({ id: target, n: 1, kcal: 600 })]);
    const c = await create(u, "meal", { clientRequestId: crid("um3"), mealSlot: "dinner", items: [manualItem("שניצל קטן", 350)] });
    await P.decideProposal(db, actor(u.id), c.id, "approve", new Date(), { resolution: "replace", targetMealId: target });
    expect(await P.undoProposal(db, actor(u.id), c.id)).toEqual({ ok: true, kind: "meal", note: "replaced_not_restored" });
  });

  it("route: undo / duplicate answers; another user cannot undo", async () => {
    const u = await newUser();
    const other = await newUser();
    const m = await create(u, "meal", { clientRequestId: crid("rt1"), mealSlot: "lunch", confirmedInChat: true, items: [manualItem("פלאפל", 550)] });
    const post = (id: string, body: unknown) => new Request(`${ORIGIN}/api/connect/manage/proposals/${id}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) });
    viewerId = other.id;
    expect((await decideRoute.POST(post(m.id, { decision: "undo" }), { params: { id: m.id } })).status).toBe(404);
    viewerId = u.id;
    const dup = await create(u, "meal", { clientRequestId: crid("rt2"), mealSlot: "lunch", items: [manualItem("פלאפל במנה", 450)] });
    const res = await decideRoute.POST(post(dup.id, { decision: "approve" }), { params: { id: dup.id } });
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error).toBe("DUPLICATE");
    expect((await decideRoute.POST(post(dup.id, { decision: "approve", resolution: "merge" }), { params: { id: dup.id } })).status).toBe(400);
    expect((await decideRoute.POST(post(m.id, { decision: "undo" }), { params: { id: m.id } })).status).toBe(200);
    viewerId = null;
  });
});

describe("6. assistant name, Hebrew labels, photo portions", () => {
  it("pairing: the assistant's own name replaces the platform default; a name the user chose is kept; markup stripped", async () => {
    const u = await newUser();
    const a = await pairing.createPairing(db, u.id, { name: "Instinct" });
    if (!a.ok) throw new Error("pair");
    const r = await pairing.redeemPairing(db, a.code, new Date(), "  אודיה <b> ");
    expect(r.ok && r.name).toBe("אודיה b");
    const b = await pairing.createPairing(db, u.id, { name: "העוזרת שלי" });
    if (!b.ok) throw new Error("pair");
    const r2 = await pairing.redeemPairing(db, b.code, new Date(), "אודיה");
    expect(r2.ok && r2.name).toBe("העוזרת שלי");
    expect(pairing.cleanAssistantName("")).toBeNull();
  });

  it("every status and save mode has a Hebrew label (no internal codes on screen)", () => {
    for (const s of ["pending", "approving", "approved", "auto_saved", "undone", "rejected", "expired", "failed"]) expect(STATUS[s]).toMatch(/[\u0590-\u05FF]/);
    for (const m of ["user_approved", "chat_confirmed", "self_reported", "auto_policy"]) expect(SAVE_MODE[m]).toMatch(/[\u0590-\u05FF]/);
    expect(statusLine("auto_saved", "chat_confirmed")).toBe("נשמר · אישרת בצ'אט");
    expect(statusLine("weird_status")).toBe("עודכן");
  });

  it("approval card: from 'אודיה', slot picker, replace/merge/add when a logged meal is similar; undo/edit after save", () => {
    const base = { proposalId: "prp_1", kind: "meal" as const, createdAt: "2026-12-24T10:00:00Z", expiresAt: "2026-12-26T10:00:00Z" };
    const preview = { date: "2026-12-24", mealSlot: "lunch", mealSlotInferred: false, name: null, items: [{ name: "בגט", grams: 200, origin: "reported", calories: 300, protein: 10, carbs: 40, fat: 8 }], totals: { calories: 300, protein: 10, carbs: 40, fat: 8 }, note: null };
    const pending = renderToStaticMarkup(createElement(ApprovalCard, { proposal: { ...base, status: "pending", preview, possibleDuplicates: [{ type: "meal", name: "בגט טונה", calories: 520, mealId: "meal_1" }], assistant: "אודיה" } }));
    expect(pending).toContain("מאת: אודיה");
    expect(pending).toContain('data-testid="slot-picker"');
    expect(pending).toContain('data-testid="dup-replace"');
    expect(pending).toContain('data-testid="dup-merge"');
    expect(pending).toContain('data-testid="dup-add"');
    expect(pending).not.toContain('data-testid="approval-approve"');
    const saved = renderToStaticMarkup(createElement(ApprovalCard, { proposal: { ...base, status: "auto_saved", saveMode: "chat_confirmed", canUndo: true, preview, possibleDuplicates: [], assistant: null } }));
    expect(saved).toContain("נשמר · אישרת בצ&#x27;אט");
    expect(saved).toContain('data-testid="saved-undo"');
    expect(saved).toContain('href="/nutrition?date=2026-12-24"');
    expect(saved).toContain("מאת: העוזרת");
    expect(targetMeals([{ type: "pending_proposal", name: "x", mealId: null }])).toEqual([]);
  });

  it("photo: 'shared, I ate a third' scales the estimate; unexpected answers fall back to all of it", () => {
    const f = new FormData();
    f.append("serving", "shared");
    f.append("portion", String(1 / 3));
    expect(portionFrom(f)).toEqual({ serving: "shared", portion: 1 / 3 });
    const bad = new FormData();
    bad.append("portion", "0.01");
    expect(portionFrom(bad)).toEqual({ serving: "personal", portion: 1 });
    const items = [{ name_he: "פיצה", name_en: "pizza", preparation: null, grams_low: 600, grams_high: 900, confidence: 0.7 }, { name_he: "פיתה", grams_low: -2, grams_high: -2 }] as any;
    const s = scaleDetected(items, 1 / 3);
    expect(s[0]).toMatchObject({ grams_low: 200, grams_high: 300 });
    expect(s[1]).toMatchObject({ grams_low: -2, grams_high: -2 });
    expect(scaleDetected(items, 1)).toBe(items);
  });
});
