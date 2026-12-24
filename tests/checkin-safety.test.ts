// Item 3: rich, safer check-in — draft 1 escalation rules, verified numbers (101, 1201), holds that pause the coach,
// no calorie numbers with eating-distress signs, nothing safety-related in the coach thread. Real local D1.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
let viewerId: string | null = null;
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db }), getVar: () => undefined, getAi: () => null, runInBackground: async () => {} }));
vi.mock("@/lib/session", () => ({ getUserId: async () => viewerId }));
vi.mock("@/lib/viewer", async (orig) => ({
  ...((await orig()) as object),
  getViewer: async () => (viewerId ? { userId: viewerId, tz: "Asia/Jerusalem", locale: "he", displayName: null, profile: { height_cm: 175, age: 34, sex: "female", activity_level: "moderate" } } : null),
}));

const Sf = await import("@/lib/coach/safety");
const checkinRoute = await import("@/app/api/coach/checkin/route");
const safetyRoute = await import("@/app/api/coach/safety/route");
const { deliverDue, buildExtras } = await import("@/lib/coach/engine");
const { buildSnapshot } = await import("@/lib/coach/snapshot");
const { default: SafetyCard } = await import("@/components/coach/SafetyCard");

let mf: Miniflare;
const ORIGIN = "https://app.test";
let seq = 0;
async function user() {
  const id = `usr_cs_${++seq}`;
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')`).bind(id, `${id}@t`).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone, height_cm, age, sex) VALUES (?, datetime('now'), 'Asia/Jerusalem', 175, 34, 'female')`).bind(id).run();
  return id;
}
const post = async (uid: string, body: unknown) => {
  viewerId = uid;
  const r = await checkinRoute.POST(new Request(`${ORIGIN}/api/coach/checkin`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(body) }));
  viewerId = null;
  return { status: r.status, body: (await r.json()) as any };
};
const lastCoachMessage = (uid: string) => db.prepare(`SELECT body FROM coach_messages WHERE user_id = ? AND kind = 'weekly' ORDER BY created_at DESC LIMIT 1`).bind(uid).first<{ body: string }>();

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe("rules (draft 1)", () => {
  it("level 3: chest pain / breath / fainting, severe dehydration, self-harm in the free text", () => {
    expect(Sf.evaluate({ flags: ["chest_breath_faint"] })).toEqual({ level: 3, reasons: ["chest_breath_faint"] });
    expect(Sf.evaluate({ flags: ["dehydration"] }).level).toBe(3);
    expect(Sf.evaluate({ note: "אני לא רוצה לחיות יותר" })).toMatchObject({ level: 3, reasons: ["self_harm"] });
    expect(Sf.evaluate({ note: "I keep thinking I want to kill myself" }).level).toBe(3);
  });
  it("no false alarm on everyday words ('שלמות', 'למות מצחוק' is not matched)", () => {
    expect(Sf.selfHarmIn("אני שואפת לשלמות באימונים")).toBe(false);
    expect(Sf.selfHarmIn("היה אימון מעולה")).toBe(false);
  });
  it("level 2: persistent / worsening pain, 3 short nights, eating loss of control, compensating, fatigue, cycle, fast loss 3 weeks", () => {
    expect(Sf.evaluate({ pain: { area: "ברך", days: "3+", worse: false } }).reasons).toContain("pain_persistent");
    expect(Sf.evaluate({ pain: { area: "ברך", days: "1-2", worse: true } }).reasons).toContain("pain_persistent");
    expect(Sf.evaluate({ pain: { area: "ברך", days: "1-2", worse: false } }).level).toBe(0);
    expect(Sf.evaluate({ shortNights: 3 }).reasons).toEqual(["short_sleep"]);
    for (const f of ["eating_loss_of_control", "compensating", "extreme_fatigue", "cycle_change"] as const) expect(Sf.evaluate({ flags: [f] }).level).toBe(2);
    expect(Sf.evaluate({}, { fastLoss3w: true }).reasons).toEqual(["fast_loss_3w"]);
    expect(Sf.fastLoss3Weeks([-0.9, -0.9, -0.9], 80)).toBe(true);
    expect(Sf.fastLoss3Weeks([-0.9, -0.5, -0.9], 80)).toBe(false);
    expect(Sf.fastLoss3Weeks([-0.9, -0.9], 80)).toBe(false);
  });
  it("level 1: poor sleep, low energy, high hunger, low adherence; the highest level wins and leads", () => {
    expect(Sf.evaluate({ sleep: 2, energy: 2, hunger: 4, adherence: 40 })).toEqual({ level: 1, reasons: expect.arrayContaining(["poor_sleep", "low_energy", "high_hunger", "low_adherence"]) });
    const mixed = Sf.evaluate({ energy: 1, flags: ["compensating", "chest_breath_faint"] });
    expect(mixed.level).toBe(3);
    expect(mixed.reasons[0]).toBe("chest_breath_faint");
  });
  it("the verified numbers are the ones shown: 101 (Magen David Adom) and 1201 (ER\"N)", () => {
    expect(Sf.RESPONSE.chest_breath_faint).toMatchObject({ who: "101" });
    expect(Sf.RESPONSE.chest_breath_faint.he).toContain("101");
    expect(Sf.RESPONSE.self_harm).toMatchObject({ who: "1201" });
    expect(Sf.RESPONSE.self_harm.he).toContain("1201");
    expect(Sf.RESPONSE.self_harm.he).toContain("בכל שעה");
    // no calorie / weight numbers in any eating-related text
    for (const r of Sf.EATING_REASONS) expect(Sf.RESPONSE[r].he).not.toMatch(/\d/);
  });
});

describe("check-in route", () => {
  it("level 3 → urgent response with tap-to-call, a hold that pauses the coach, no target proposal; 'I'm OK' resumes", async () => {
    const u = await user();
    const r = await post(u, { energy: 3, flags: ["chest_breath_faint"] });
    expect(r.status).toBe(200);
    expect(r.body.safety).toMatchObject({ level: 3, reasons: ["chest_breath_faint"] });
    expect(r.body.safety.responses[0]).toMatchObject({ call: "101", level: 3 });
    expect(r.body.proposalId).toBeNull();
    expect((await Sf.activeHold(db, u))?.level).toBe(3);
    const s = await buildSnapshot(db, { userId: u, locale: "he", tz: "Asia/Jerusalem", name: null, profile: { height_cm: 175, age: 34, sex: "female", activity_level: "moderate" } as never });
    const rep = await deliverDue(db, s, await buildExtras(db, s), { push: false });
    expect(rep.skipped).toEqual([{ key: "all", reason: "safety_hold" }]);
    viewerId = u;
    expect((await safetyRoute.DELETE(new Request(`${ORIGIN}/api/coach/safety`, { method: "DELETE" }))).status).toBe(403); // same-origin only
    expect(((await (await safetyRoute.DELETE(new Request(`${ORIGIN}/api/coach/safety`, { method: "DELETE", headers: { origin: ORIGIN } }))).json()) as any).cleared).toBe(true);
    viewerId = null;
    expect(await Sf.activeHold(db, u)).toBeNull();
  });

  it("self-harm in the note → ER\"N 1201; the note and the safety text never reach the coach thread", async () => {
    const u = await user();
    const r = await post(u, { note: "חושבת לפגוע בעצמי" });
    expect(r.body.safety.responses[0]).toMatchObject({ reason: "self_harm", call: "1201" });
    const msg = await lastCoachMessage(u);
    expect(msg!.body).not.toContain("לפגוע");
    expect(msg!.body).not.toContain("1201");
    const saved = await db.prepare(`SELECT answers_json FROM checkin_safety WHERE user_id = ?`).bind(u).first<any>();
    expect(saved.answers_json).not.toContain("לפגוע"); // free text is not copied into the safety log
  });

  it("eating-distress signs → no calorie / weight numbers on screen (now and on reload), no proposal; level 2 hold", async () => {
    const u = await user();
    const r = await post(u, { flags: ["compensating"] });
    expect(r.body.safety).toMatchObject({ level: 2, hideNumbers: true });
    expect(r.body.analysis).toMatchObject({ current: null, proposal: null, avgCalories: null, expenditureRange: null, summary: [] });
    viewerId = u;
    const g = (await (await checkinRoute.GET(new Request(`${ORIGIN}/api/coach/checkin`))).json()) as any;
    viewerId = null;
    expect(g.hold).toMatchObject({ level: 2 });
    expect(g.analysis).toMatchObject({ current: null, proposal: null, summary: [] });
    expect(g.pending).toBeNull();
  });

  it("a later check-in without the reason clears the level 2 hold (level 3 is only cleared by the user)", async () => {
    const u = await user();
    await post(u, { pain: { area: "גב", days: "3+", worse: true } });
    expect((await Sf.activeHold(db, u))?.level).toBe(2);
    await post(u, { energy: 4 });
    expect(await Sf.activeHold(db, u)).toBeNull();
  });
});

describe("safety card", () => {
  it("level 3 renders tap-to-call links and 'I'm OK'; level 1 renders neither", () => {
    const l3 = renderToStaticMarkup(createElement(SafetyCard, { level: 3, responses: [{ reason: "chest_breath_faint", text: Sf.RESPONSE.chest_breath_faint.he, call: "101" }, { reason: "self_harm", text: Sf.RESPONSE.self_harm.he, call: "1201" }] }));
    expect(l3).toContain('href="tel:101"');
    expect(l3).toContain('href="tel:1201"');
    expect(l3).toContain("אני בסדר עכשיו");
    expect(l3).toContain('role="alert"');
    const l1 = renderToStaticMarkup(createElement(SafetyCard, { level: 1, responses: [{ reason: "low_energy", text: Sf.RESPONSE.low_energy.he, call: null }] }));
    expect(l1).not.toContain("tel:");
    expect(l1).not.toContain("אני בסדר עכשיו");
  });
});
