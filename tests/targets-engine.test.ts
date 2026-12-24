// Item 2: transparent adaptive targets — phases, expenditure range, bounds (floor, ±250/week, ≤1% loss/week),
// and EVERY target change recorded with its reason and shown to the user. Real local D1 for the history parts.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
let viewerId: string | null = null;
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db }), getVar: () => undefined, runInBackground: async () => {} }));
vi.mock("@/lib/session", () => ({ getUserId: async () => viewerId }));
vi.mock("@/lib/viewer", async (orig) => ({
  ...((await orig()) as object),
  getViewer: async () => (viewerId ? { userId: viewerId, tz: "Asia/Jerusalem", locale: "he", displayName: null, profile: null } : null),
}));

const { analyzeWeek } = await import("@/lib/coach/adaptive");
const Ph = await import("@/lib/coach/phases");
const { setNutritionTarget, saveInsight, resolveInsightApproval } = await import("@/lib/db");
const { recentTargetChanges } = await import("@/lib/coach/target-changes");
const phaseRoute = await import("@/app/api/targets/phase/route");
const targetsRoute = await import("@/app/api/targets/route");

let mf: Miniflare;
const ORIGIN = "https://app.test";
const TODAY = "2026-12-24";
const day = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** A snapshot with 14 fully logged days at `kcal`, weights from `startKg` moving `kgPerWeek`, current target `target`. */
function snap(o: { kcal: number; startKg: number; kgPerWeek: number; target: number; goal?: string; sex?: string }) {
  const days14 = Array.from({ length: 14 }, (_, i) => ({ date: day(i - 13), calories: o.kcal, protein: 150, carbs: 200, fat: 70 }));
  const weights = Array.from({ length: 8 }, (_, i) => ({ date: day(-14 + i * 2), kg: Math.round((o.startKg + (o.kgPerWeek * (i * 2)) / 7) * 100) / 100 }));
  const last = weights[weights.length - 1].kg;
  return {
    locale: "he",
    today: TODAY,
    days14,
    weights,
    trend: { latest: last, trend: last, kgPerWeek: o.kgPerWeek, lastWeighIn: TODAY, daysSinceWeighIn: 0 },
    target: { calories_kcal: o.target, protein_g: 150, carbs_g: 200, fat_g: 70 },
    profile: { height_cm: 178, age: 35, sex: o.sex ?? "male", activity_level: "moderate" },
    goal: { goal_type: o.goal ?? "weight_loss" },
    workoutsThisWeek: 3,
    trainingDaysPerWeek: 4,
  } as never;
}
const phase = (p: "cut" | "maintain" | "bulk" | "diet_break") => ({ phase: p, source: "chosen" as const, startedAt: TODAY, endsAt: null, resumePhase: null });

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

describe("engine: phases, range, bounds — every number explained", () => {
  it("cut never aims faster than 1% of body weight a week (any weight)", () => {
    for (const kg of [45, 60, 80, 120, 200]) {
      const r = Ph.phaseRate("cut", kg);
      expect(r).toBeLessThan(0);
      expect(-r).toBeLessThanOrEqual(kg * 0.01 + 1e-9);
    }
    expect(Ph.phaseRate("maintain", 80)).toBe(0);
    expect(Ph.phaseRate("diet_break", 80)).toBe(0);
    expect(Ph.phaseRate("bulk", 80)).toBe(0.2);
  });

  it("returns an expenditure RANGE (not a single number) and the phase it worked toward", () => {
    const a = analyzeWeek(snap({ kcal: 2400, startKg: 82, kgPerWeek: 0, target: 2400 }), phase("cut"));
    expect(a.expenditure.method).toBe("blend");
    expect(a.expenditureRange!.low).toBeLessThan(a.expenditure.estimate!);
    expect(a.expenditureRange!.high).toBeGreaterThan(a.expenditure.estimate!);
    expect(a.phase?.phase).toBe("cut");
    expect(a.summary.join(" ")).toContain("שלב: חיטוב");
    expect(a.summary.join(" ")).toMatch(/הוצאה קלורית משוערת: \d+–\d+/);
  });

  it("weekly change is capped at 250 kcal and the reason says so", () => {
    const a = analyzeWeek(snap({ kcal: 2800, startKg: 85, kgPerWeek: 0, target: 2800 }), phase("cut"));
    expect(a.proposal!.calories).toBe(2550);
    expect(a.bounds.applied).toContain("max_weekly_change");
    expect(a.reason).toContain("מוגבל ל-250 קלוריות בשבוע");
  });

  it("the safety floor wins and is explained", () => {
    const a = analyzeWeek(snap({ kcal: 1500, startKg: 60, kgPerWeek: 0, target: 1700, sex: "male" }), phase("cut"));
    expect(a.proposal!.calories).toBe(a.bounds.floor);
    expect(a.bounds.applied).toContain("floor");
    expect(a.reason).toContain("הגבול הבטיחותי");
  });

  it("a plan that would lose more than 1%/week is raised to the 1% line, and the reason says so", () => {
    // Eats far below an expenditure of ~3000: even the capped step would mean a loss faster than 1%/week.
    const a = analyzeWeek(snap({ kcal: 3000, startKg: 80, kgPerWeek: 0, target: 1700 }), phase("cut"));
    expect(a.bounds.applied).toContain("max_loss_rate");
    expect(a.reason).toContain("1% ממשקל הגוף");
    const est = a.expenditure.estimate!;
    expect(a.proposal!.calories).toBeGreaterThanOrEqual(est - Math.round(80 * 0.01 * 7700 / 7) - 10);
  });

  it("maintain aims at zero; on track → no change, with a reason", () => {
    const a = analyzeWeek(snap({ kcal: 2500, startKg: 78, kgPerWeek: 0, target: 2500, goal: "maintenance" }), phase("maintain"));
    expect(a.targetRateKgPerWeek).toBe(0);
    expect(a.proposal).toBeNull();
    expect(a.reason).toContain("אין סיבה לשנות");
  });
});

describe("phases: the user's choice; a diet break is temporary", () => {
  it("defaults from the goal; a diet break needs an end 7–28 days ahead and returns to the previous phase", async () => {
    const u = "usr_ph_1";
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'ph1@t', 'x')`).bind(u).run();
    expect((await Ph.getPhase(db, u, TODAY, "weight_loss")).phase).toBe("cut");
    expect((await Ph.getPhase(db, u, TODAY, "weight_loss")).source).toBe("from_goal");
    const cur = await Ph.getPhase(db, u, TODAY, "weight_loss");
    await expect(Ph.setPhase(db, u, "diet_break", TODAY, cur, null)).rejects.toMatchObject({ code: "BREAK_NEEDS_END" });
    await expect(Ph.setPhase(db, u, "diet_break", TODAY, cur, day(3))).rejects.toMatchObject({ code: "BAD_END" });
    await expect(Ph.setPhase(db, u, "diet_break", TODAY, cur, day(40))).rejects.toMatchObject({ code: "BAD_END" });
    await Ph.setPhase(db, u, "diet_break", TODAY, cur, day(14));
    expect(await Ph.getPhase(db, u, TODAY, "weight_loss")).toMatchObject({ phase: "diet_break", endsAt: day(14), resumePhase: "cut" });
    expect((await Ph.getPhase(db, u, day(15), "weight_loss")).phase).toBe("cut"); // after the break
  });

  it("route: same-origin + session; invalid break → 422", async () => {
    viewerId = "usr_ph_r";
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'phr@t', 'x')`).bind(viewerId).run();
    await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at) VALUES (?, datetime('now'))`).bind(viewerId).run();
    const post = (body: unknown, origin: string | null = ORIGIN) => phaseRoute.POST(new Request(`${ORIGIN}/api/targets/phase`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) }));
    expect((await post({ phase: "bulk" }, null)).status).toBe(403);
    expect((await post({ phase: "diet_break" })).status).toBe(422);
    const ok = await post({ phase: "bulk" });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as any).phase.phase).toBe("bulk");
    viewerId = null;
  });
});

describe("every target change is recorded with its reason (and shown)", () => {
  it("onboarding, a manual edit and an approved weekly proposal each leave a visible, explained entry", async () => {
    const u = "usr_tc_1";
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'tc1@t', 'x')`).bind(u).run();
    await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at) VALUES (?, datetime('now'))`).bind(u).run();
    await setNutritionTarget(db, u, { calories_kcal: 2300, protein_g: 150, carbs_g: 230, fat_g: 75, approved: true, change: { kind: "onboarding", reason: "יעד התחלתי" } });
    viewerId = u;
    const edit = await targetsRoute.POST(new Request(`${ORIGIN}/api/targets`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ calories: 2200, protein: 150, carbs: 205, fat: 75 }) }));
    expect(edit.status).toBe(200);
    viewerId = null;
    const ins = await saveInsight(
      db,
      u,
      { insight_type: "weekly_checkin", title: "x", body: "ההוצאה שלך כ-2500 קלוריות; הורדה מתונה של 200 תקרב את הקצב ליעד.", data_used: { analysis: { expenditureRange: { low: 2380, high: 2620 }, phase: { phase: "cut" }, bounds: { applied: [] } } }, confidence: "MEDIUM", requires_approval: true },
      { type: "set_nutrition_targets", calories_kcal: 2000, protein_g: 150, carbs_g: 155, fat_g: 75 } as never
    );
    expect((await resolveInsightApproval(db, u, ins.id, true)).ok).toBe(true);
    const ch = await recentTargetChanges(db, u);
    expect(ch.map((c) => c.kind)).toEqual(["weekly_approved", "user_edit", "onboarding"]);
    expect(ch[0]).toMatchObject({ from: { calories: 2200 }, to: { calories: 2000 }, reason: expect.stringContaining("הורדה מתונה של 200") });
    expect(ch[0].basis).toMatchObject({ expenditureRange: { low: 2380, high: 2620 }, phase: { phase: "cut" } });
    expect(ch[1]).toMatchObject({ from: { calories: 2300 }, to: { calories: 2200 }, reason: "עדכנת את היעד בעצמך." });
    expect(ch[2].from).toBeNull();
  });

  it("a change with no reason given is still recorded (never silent)", async () => {
    const u = "usr_tc_2";
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'tc2@t', 'x')`).bind(u).run();
    await setNutritionTarget(db, u, { calories_kcal: 2100, protein_g: 140, carbs_g: 220, fat_g: 70 });
    expect((await recentTargetChanges(db, u))[0]).toMatchObject({ kind: "other", reason: "היעד עודכן." });
  });
});
