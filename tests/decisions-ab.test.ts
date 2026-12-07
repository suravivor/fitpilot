// Decisions of 2026-12-06:
//  A — lock-screen pushes carry no personal details; the full text stays in the in-app inbox.
//  B — Open Food Facts scans are cached for the scanning user only, never in the shared food database,
//      get no "trusted source" boost, and keep their source label.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { evaluateNudges, type Extras } from "@/lib/coach/rules";
import { lifeCoachState } from "@/lib/coach/lifecoach";
import type { Snapshot } from "@/lib/coach/snapshot";

let db: D1Database;
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db }), getVar: () => undefined, runInBackground: async () => {} }));
vi.mock("@/lib/session", () => ({ getUserId: async () => null }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const { pushPayload } = await import("@/lib/coach/engine");
const { lookupBarcode, searchFoods } = await import("@/lib/repo/foods");
const { rankFoods } = await import("@/lib/food/match");

// ── A ──
function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    userId: "u1", locale: "he", tz: "Asia/Jerusalem", name: "דנה", now: new Date("2026-12-06T13:00:00Z"), today: "2026-12-06", minutes: 15 * 60 + 30, weekday: 0,
    goal: { goal_type: "weight_loss" } as Snapshot["goal"],
    target: { calories_kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60 } as Snapshot["target"],
    todayTotals: { calories: 900, protein: 40, carbs: 100, fat: 30 }, todayMeals: 2, lastMealMinutesAgo: 120,
    days14: [], loggedDays7: 5, avgProtein7: 120, avgCalories7: 1900, weights: [],
    trend: { latest: 80, trend: 80, kgPerWeek: null, lastWeighIn: "2026-11-20", daysSinceWeighIn: 16 },
    plan: null, nextDay: { id: "d1", name: "רגליים A", exercises: [] } as unknown as Snapshot["nextDay"], trainingDaysPerWeek: 4, workoutsThisWeek: 0, workoutToday: false, lastWorkoutDate: "2026-12-01", workoutDates: [],
    consecutiveTrainingDays: 0, habitsToday: { water_ml: 400 } as Snapshot["habitsToday"], waterGoalMl: 2500,
    settings: { proactive_coaching_enabled: 1, notifications_enabled: 1, quiet_hours_start: null, quiet_hours_end: null, workout_reminders: 1, nutrition_reminders: 1, checkin_reminders: 1, user_id: "u1", morning_time: "08:00", evening_time: "21:00" } as Snapshot["settings"],
    commitments: [], memory: [], profile: { age: 30, height_cm: 170, sex: "female", activity_level: "light", dietary_prefs: null, allergies: null },
    ...over,
  } as Snapshot;
}
const x: Extras = { suggestions: [{ key: "k", name: "קוטג'", macros: { calories: 240, protein: 28, carbs: 4, fat: 12 } }] as Extras["suggestions"], suggestionContext: null, pendingApproval: false, checkinDoneThisWeek: false, lifeCoach: null };

describe("A — lock-screen privacy", () => {
  it("every event the coach can push becomes a generic notification (no numbers, foods or workout names)", () => {
    const moments = [8 * 60 + 10, 9 * 60 + 30, 11 * 60, 13 * 60, 15 * 60 + 30, 16 * 60 + 30, 18 * 60, 21 * 60 + 10];
    const lc = lifeCoachState({ now: new Date("2026-12-06T08:00:00Z"), today: "2026-12-06", checkinDay: 0, signupAt: new Date("2026-11-01T08:00:00Z"), signupLocal: "2026-11-01", firstWeightAt: new Date("2026-11-01T08:00:00Z"), firstWaistAt: null, firstWeightLocal: "2026-11-01", firstWaistLocal: null, lastWeightDate: "2026-11-20", lastWaistDate: null, checkinDoneThisCycle: false, snoozeUntil: null, skippedCycle: null });
    const events = moments.flatMap((m) => [...evaluateNudges(snap({ minutes: m }), x), ...evaluateNudges(snap({ minutes: m }), { ...x, lifeCoach: lc })]);
    expect(events.length).toBeGreaterThan(4); // the scenario really produces several kinds
    const withDetails = events.filter((e) => /\d/.test(e.title + e.body));
    expect(withDetails.length).toBeGreaterThan(0); // the inbox text keeps the details…
    for (const e of events) {
      const p = pushPayload(e, "he");
      const text = p.title + " " + p.body;
      expect(text).not.toMatch(/\d/); // …the lock screen never does
      expect(text).not.toContain("קוטג'");
      expect(text).not.toContain("רגליים");
      expect(text).toContain("FitPilot");
    }
  });
});

// ── B ──
let mf: Miniflare;
beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  for (const u of ["ua", "ub"]) await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')`).bind(u, `${u}@t`).run();
  // A legacy shared OFF row, as the old code cached it (user_id NULL).
  await db
    .prepare(`INSERT INTO food_items (id, user_id, name, default_unit, calories_per_100, protein_per_100, carbs_per_100, fat_per_100, barcode, source, verified, category) VALUES ('off_legacy', NULL, 'חטיף חלבון ישן', 'g', 380, 30, 40, 10, '7290000000001', 'OFF', 0, 'packaged')`)
    .run();
  vi.stubGlobal("fetch", async () =>
    new Response(JSON.stringify({ status: 1, product: { product_name: "Protein yogurt", product_name_he: "יוגורט חלבון", brands: "TestBrand", nutriments: { "energy-kcal_100g": 70, proteins_100g: 10, carbohydrates_100g: 5, fat_100g: 1 } } }), { status: 200 })
  );
}, 60_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await mf?.dispose();
});

describe("B — Open Food Facts stays per user", () => {
  it("a scan is cached for the scanning user only", async () => {
    const f = await lookupBarcode(db, "ua", "7290000000099");
    expect(f?.source).toBe("OFF");
    const row = await db.prepare(`SELECT user_id FROM food_items WHERE barcode = '7290000000099'`).all<{ user_id: string | null }>();
    expect(row.results.map((r) => r.user_id)).toEqual(["ua"]);
    expect((await searchFoods(db, "ua", "יוגורט חלבון")).some((r) => r.barcode === "7290000000099")).toBe(true);
    expect((await searchFoods(db, "ub", "יוגורט חלבון")).some((r) => r.barcode === "7290000000099")).toBe(false);
  });
  it("another user scanning the same product gets their own copy (nothing shared)", async () => {
    await lookupBarcode(db, "ub", "7290000000099");
    const rows = await db.prepare(`SELECT user_id FROM food_items WHERE barcode = '7290000000099' ORDER BY user_id`).all<{ user_id: string }>();
    expect(rows.results.map((r) => r.user_id)).toEqual(["ua", "ub"]);
  });
  it("legacy shared OFF rows no longer appear in anyone's search or barcode match", async () => {
    expect((await searchFoods(db, "ua", "חטיף חלבון ישן")).some((r) => r.id === "off_legacy")).toBe(false);
    const viaBarcode = await lookupBarcode(db, "ua", "7290000000001");
    expect(viaBarcode?.id).not.toBe("off_legacy");
    expect(viaBarcode?.user_id).toBe("ua");
  });
  it("no ranking boost for OFF", () => {
    const base = { user_id: null, name: "יוגורט", name_en: null, aliases: null, category: null, calories_per_100: 60, protein_per_100: 5, carbs_per_100: 5, fat_per_100: 2, fiber_per_100: null, serving_g: null, serving_label: null, verified: 0, barcode: null, alcohol_per_100: null, units: null };
    const r = rankFoods("יוגורט", [{ ...base, id: "a", source: "OFF" }, { ...base, id: "b", source: "GENERIC_REF" }] as never, 2);
    expect(r[0].score).toBe(r[1].score);
  });
});
