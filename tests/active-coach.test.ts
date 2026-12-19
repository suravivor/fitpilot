// Active Coach, hydration and the USDA Hebrew food import (upgrade 7.12.2026).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { activeInterventions, adaptiveLimits, assistantIsPrimary, plateau } from "@/lib/coach/active";
import { evaluateNudges, type Extras } from "@/lib/coach/rules";
import { expectedByNow, suggestWaterGoal, waterGoalToday, waterReminder } from "@/lib/hydration";
import type { Snapshot } from "@/lib/coach/snapshot";

let db: D1Database;
let mf: Miniflare;
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db }), getVar: () => undefined, runInBackground: async () => {} }));
vi.mock("@/lib/session", () => ({ getUserId: async () => null }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
const { engagement, assistantLastUsed } = await import("@/lib/coach/engine");
const { coordinationState } = await import("@/lib/coach/coordination");
const { searchFoods } = await import("@/lib/repo/foods");
const { sweetDrinksOn, waterWeek } = await import("@/lib/hydration");
const { buildImport, splitCsv } = await import("../scripts/usda-import.mjs");

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    userId: "u1", locale: "he", tz: "Asia/Jerusalem", name: "דנה", now: new Date("2026-12-07T13:00:00Z"), today: "2026-12-07", minutes: 15 * 60, weekday: 1,
    goal: { goal_type: "weight_loss" } as Snapshot["goal"],
    target: { calories_kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60 } as Snapshot["target"],
    todayTotals: { calories: 900, protein: 60, carbs: 100, fat: 30 }, todayMeals: 2, lastMealMinutesAgo: 120,
    days14: [], loggedDays7: 5, avgProtein7: 120, avgCalories7: 1900, weights: [],
    trend: { latest: 80, trend: 80, kgPerWeek: null, lastWeighIn: "2026-12-06", daysSinceWeighIn: 1 },
    plan: null, nextDay: null, trainingDaysPerWeek: 3, workoutsThisWeek: 0, workoutToday: false, lastWorkoutDate: "2026-12-05", workoutDates: ["2026-12-05"],
    consecutiveTrainingDays: 0, habitsToday: null, waterGoalMl: 2500,
    settings: { proactive_coaching_enabled: 1, notifications_enabled: 1, quiet_hours_start: null, quiet_hours_end: null, workout_reminders: 1, nutrition_reminders: 1, checkin_reminders: 1, user_id: "u1", morning_time: "08:00", evening_time: "21:00" } as Snapshot["settings"],
    commitments: [], memory: [], profile: { age: 30, height_cm: 170, sex: "female", activity_level: "light", dietary_prefs: null, allergies: null },
    ...over,
  } as Snapshot;
}
const x: Extras = { suggestions: [], suggestionContext: null, pendingApproval: false, checkinDoneThisWeek: false, lifeCoach: null };
const keys = (s: Snapshot) => activeInterventions(s).map((e) => e.dedupeKey.split(":")[0]);

describe("Active Coach interventions", () => {
  it("calories running out: adjusts the rest of the day, no judgement; over the target says it is fine", () => {
    const near = activeInterventions(snap({ todayTotals: { calories: 1850, protein: 110, carbs: 200, fat: 60 } })).find((e) => e.dedupeKey.startsWith("calories:"))!;
    expect(near.body).toMatch(/חלבון/);
    const over = activeInterventions(snap({ todayTotals: { calories: 2300, protein: 140, carbs: 250, fat: 80 } })).find((e) => e.dedupeKey.startsWith("calories:"))!;
    expect(over.title).toMatch(/זה בסדר/);
    expect(over.body).not.toMatch(/נכשל|רע|אסור/);
    expect(keys(snap())).not.toContain("calories"); // plenty left → silent
  });

  it("missed workout: a short question + lighter alternative, only once the plan's rhythm has passed, and never changes the plan", () => {
    const s = snap({ minutes: 10 * 60, lastWorkoutDate: "2026-12-02", workoutDates: ["2026-12-02"] });
    const e = activeInterventions(s).find((e) => e.dedupeKey.startsWith("missed:"))!;
    expect(e.body).toMatch(/20 דקות/);
    expect(e.body).toMatch(/בלי אישור שלך/);
    expect(keys(snap({ minutes: 10 * 60, lastWorkoutDate: "2026-12-05" }))).not.toContain("missed"); // 2 days, rhythm is 2
    // it replaces today's plain workout reminder, so the user gets one message about training, not two
    const all = evaluateNudges({ ...s, minutes: 16 * 60 + 10 } as Snapshot, x).map((e) => e.dedupeKey.split(":")[0]);
    expect(all.filter((k) => k === "workout").length).toBe(0);
  });

  it("gone quiet: a gentle check after 2+ days without logs, not for a brand-new or long-gone user", () => {
    const days14 = [{ date: "2026-12-04", calories: 1800, protein: 100, carbs: 1, fat: 1, meals: 3 }] as Snapshot["days14"];
    expect(keys(snap({ minutes: 12 * 60, todayMeals: 0, days14 }))).toContain("quiet");
    expect(keys(snap({ minutes: 12 * 60, todayMeals: 0, days14: [] }))).not.toContain("quiet");
    expect(keys(snap({ minutes: 12 * 60, todayMeals: 0, days14: [{ ...days14[0], date: "2026-11-25" }] }))).not.toContain("quiet");
  });

  it("progress: praise only from real numbers", () => {
    const good = activeInterventions(snap({ weekday: 1, minutes: 10 * 60, trend: { latest: 79, trend: 79, kgPerWeek: -0.5, lastWeighIn: "2026-12-06", daysSinceWeighIn: 1 }, avgProtein7: 145 }));
    expect(good.find((e) => e.dedupeKey.startsWith("progress:"))!.body).toMatch(/0\.5/);
    expect(keys(snap({ weekday: 1, minutes: 10 * 60, avgProtein7: 80 }))).not.toContain("progress");
  });

  it("plateau: weight steady 3+ weeks on a loss goal → one change, offered not applied", () => {
    const w = [["2026-11-09", 80.2], ["2026-11-12", 80.0], ["2026-11-20", 80.1], ["2026-11-27", 79.9], ["2026-12-04", 80.1]].map(([date, kg]) => ({ date: date as string, kg: kg as number }));
    expect(plateau(w, "2026-12-07", "weight_loss")).not.toBeNull();
    expect(plateau(w.map((p, i) => ({ ...p, kg: 82 - i })), "2026-12-07", "weight_loss")).toBeNull(); // losing
    expect(plateau(w, "2026-12-07", "maintenance")).toBeNull(); // steady is the goal
    const e = activeInterventions(snap({ weekday: 1, minutes: 10 * 60, weights: w.map((p) => ({ ...p })) as Snapshot["weights"] })).find((e) => e.dedupeKey.startsWith("plateau:"))!;
    expect(e.body).toMatch(/רק אחרי אישור שלך/);
  });

  it("channel and frequency", () => {
    const now = new Date("2026-12-07T12:00:00Z");
    expect(assistantIsPrimary("2026-12-06T09:00:00.000Z", now)).toBe(true);
    expect(assistantIsPrimary("2026-12-01T09:00:00.000Z", now)).toBe(false);
    expect(assistantIsPrimary(null, now)).toBe(false);
    expect(adaptiveLimits(3, 10, 0)).toEqual({ maxPerDay: 1, minPriority: 3 });
    expect(adaptiveLimits(3, 10, 2)).toEqual({ maxPerDay: 2, minPriority: 2 });
    expect(adaptiveLimits(3, 10, 6)).toEqual({ maxPerDay: 3, minPriority: 0 });
    expect(adaptiveLimits(3, 2, 0)).toEqual({ maxPerDay: 3, minPriority: 0 }); // too little to judge
  });
});

describe("hydration", () => {
  it("suggests a personal goal from weight and activity, never under a reported medical limit", () => {
    expect(suggestWaterGoal({ weightKg: 60, activityLevel: "light", healthNotes: null })).toMatchObject({ kind: "suggested", ml: 1800 });
    expect(suggestWaterGoal({ weightKg: 90, activityLevel: "very_active", healthNotes: null })).toMatchObject({ kind: "suggested", ml: 3000 });
    expect(suggestWaterGoal({ weightKg: 150, activityLevel: "active", healthNotes: null })).toMatchObject({ ml: 3500 }); // bounded
    expect(suggestWaterGoal({ weightKg: 80, activityLevel: null, healthNotes: "אי ספיקת כליות, הגבלת נוזלים" })).toEqual({ kind: "medical" });
    expect(suggestWaterGoal({ weightKg: null, activityLevel: null, healthNotes: null })).toEqual({ kind: "no_data" });
  });
  it("the user's own goal wins; workout days add 500 ml; a medical note without an own goal means no goal", () => {
    const sug = suggestWaterGoal({ weightKg: 70, activityLevel: "light", healthNotes: null });
    expect(waterGoalToday(2500, false, sug, false)).toBe(2100);
    expect(waterGoalToday(2500, false, sug, true)).toBe(2600);
    expect(waterGoalToday(3000, true, sug, false)).toBe(3000);
    expect(waterGoalToday(2500, false, { kind: "medical" }, true)).toBe(0);
    expect(waterGoalToday(1800, true, { kind: "medical" }, true)).toBe(1800); // set with their doctor: kept, no extra
  });
  it("reminds by pace, at most two a day, quiet after the goal, right after a drink, and when only slightly behind", () => {
    expect(expectedByNow(2800, 14 * 60)).toBe(1400);
    expect(waterReminder({ goal: 2800, drankMl: 300, nowMin: 14 * 60, minutesSinceLastDrink: 120, trainedToday: false })).toEqual({ slot: 1, behindMl: 1100 });
    expect(waterReminder({ goal: 2800, drankMl: 300, nowMin: 17 * 60, minutesSinceLastDrink: 120, trainedToday: false })?.slot).toBe(2);
    expect(waterReminder({ goal: 2800, drankMl: 2800, nowMin: 17 * 60, minutesSinceLastDrink: 300, trainedToday: false })).toBeNull();
    expect(waterReminder({ goal: 2800, drankMl: 300, nowMin: 14 * 60, minutesSinceLastDrink: 20, trainedToday: false })).toBeNull();
    expect(waterReminder({ goal: 2800, drankMl: 1200, nowMin: 14 * 60, minutesSinceLastDrink: 120, trainedToday: false })).toBeNull();
    expect(waterReminder({ goal: 0, drankMl: 0, nowMin: 14 * 60, minutesSinceLastDrink: null, trainedToday: false })).toBeNull();
  });
});

describe("D1: channel, engagement, assistant hand-off, drinks, USDA import", () => {
  let tmp: string;
  beforeAll(async () => {
    mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
    db = (await mf.getD1Database("DB")) as unknown as D1Database;
    const dir = path.join(__dirname, "../migrations");
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      const stmts = fs.readFileSync(path.join(dir, file), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
      for (const s of stmts) await db.prepare(s).run();
    }
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('c1','c1@t','x'), ('c2','c2@t','x')`).run();
    // A small USDA-shaped CSV (same columns and quoting as the real SR Legacy export).
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "usda-"));
    const sub = path.join(tmp, "FoodData_Central_sr_legacy_food_csv_2018-04");
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, "food.csv"), [
      '"fdc_id","data_type","description","food_category_id","publication_date"',
      '"171477","sr_legacy_food","Chicken, broilers or fryers, breast, meat only, cooked, roasted","5","2019-04-01"',
      '"173944","sr_legacy_food","Bananas, raw","9","2019-04-01"',
      '"169098","sr_legacy_food","Orange juice, raw","9","2019-04-01"',
    ].join("\n"));
    fs.writeFileSync(path.join(sub, "food_nutrient.csv"), [
      '"id","fdc_id","nutrient_id","amount","data_points","derivation_id","min","max","median","footnote","min_year_acquired"',
      ...[["171477", 1008, 165], ["171477", 1003, 31.02], ["171477", 1004, 3.57], ["171477", 1005, 0],
          ["173944", 1008, 89], ["173944", 1003, 1.09], ["173944", 1004, 0.33], ["173944", 1005, 22.84], ["173944", 1079, 2.6], ["173944", 2000, 12.23],
          ["169098", 1008, 45], ["169098", 1003, 0.7], ["169098", 1004, 0.2], ["169098", 1005, 10.4], ["169098", 2000, 8.4]].map(([f, n, a], i) => `"${i}","${f}","${n}","${a}","","","","","","",""`),
    ].join("\n"));
  }, 60_000);

  it("CSV parsing handles quoted commas", () => {
    expect(splitCsv('"1","Chicken, broilers","x ""y"""')).toEqual(["1", "Chicken, broilers", 'x "y"']);
  });

  it("imports only exact USDA matches with Hebrew names; old generic rows leave search but stay in the DB", async () => {
    const map = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/usda-he-foods.json"), "utf8"));
    const r = await buildImport({ csvDir: path.join(tmp, "FoodData_Central_sr_legacy_food_csv_2018-04"), map });
    expect(r.matched.map((m: { key: string }) => m.key).sort()).toEqual(["banana", "chicken_breast_roasted", "orange_juice"]);
    expect(r.skipped.length).toBe(map.foods.length - 3); // everything else is skipped, not guessed
    for (const s of r.sql.trim().split("\n")) await db.prepare(s).run();
    const hits = await searchFoods(db, "c1", "חזה עוף");
    expect(hits[0]).toMatchObject({ id: "usda_171477", source: "USDA", calories_per_100: 165 });
    expect(hits.some((h: { id: string }) => h.id === "gf_chicken_breast_cooked")).toBe(false); // superseded in search
    expect(await db.prepare(`SELECT id FROM food_items WHERE id = 'gf_chicken_breast_cooked'`).first()).not.toBeNull(); // still there
    const oj = await db.prepare(`SELECT sugar_per_100, units FROM food_items WHERE id = 'usda_169098'`).first<{ sugar_per_100: number; units: string }>();
    expect(oj!.sugar_per_100).toBe(8.4);
    // idempotent: running the same import again changes nothing
    for (const s of r.sql.trim().split("\n")) await db.prepare(s).run();
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM food_items WHERE source = 'USDA'`).first<{ n: number }>())!.n).toBe(3);
  });

  it("sweet drinks are food (calories + sugar), not water; the week of water averages logged days", async () => {
    await db.prepare(`INSERT INTO meals (id, user_id, logged_at, local_date, meal_slot) VALUES ('mj','c1','2026-12-07 10:00:00','2026-12-07','breakfast')`).run();
    await db.prepare(`INSERT INTO meal_items (id, meal_id, food_item_id, food_name, quantity, unit, calories_kcal, protein_g, carbs_g, fat_g) VALUES ('ij','mj','usda_169098','מיץ תפוזים',250,'ml',112,1.8,26,0.5), ('ic','mj','gf_cola','קולה',330,'ml',139,0,35,0)`).run();
    expect(await sweetDrinksOn(db, "c1", "2026-12-07")).toEqual({ count: 2, kcal: 251, sugarG: 21, sugarUnknown: 1 });
    await db.prepare(`INSERT INTO habit_logs (id, user_id, local_date, water_ml) VALUES ('h1','c1','2026-12-05',2000), ('h2','c1','2026-12-07',1000)`).run();
    const w = await waterWeek(db, "c1", "2026-12-07");
    expect(w.days.length).toBe(7);
    expect(w.avgMl).toBe(1500);
  });

  it("engagement and the assistant channel come from real rows", async () => {
    for (let i = 0; i < 5; i++) await db.prepare(`INSERT INTO coach_messages (id, user_id, role, kind, body, dedupe_key, read_at) VALUES (?, 'c1', 'coach', 'nudge', 'x', ?, ?)`).bind(`cm${i}`, `k${i}`, i === 0 ? "2026-12-07 10:00:00" : null).run();
    expect(await engagement(db, "c1")).toEqual({ sent7: 5, read7: 1 });
    expect(await assistantLastUsed(db, "c1")).toBeNull();
    await db.prepare(`INSERT INTO assistant_tokens (id, user_id, name, token_hash, prefix, scopes, expires_at, last_used_at) VALUES ('t1','c1','Instinct','h','fpc_x','[]','2099-01-01T00:00:00.000Z','2026-12-07T09:00:00.000Z'), ('t2','c1','old','h2','fpc_y','[]','2099-01-01T00:00:00.000Z',NULL)`).run();
    expect(await assistantLastUsed(db, "c1")).toBe("2026-12-07T09:00:00.000Z");
    await db.prepare(`UPDATE assistant_tokens SET revoked_at = datetime('now') WHERE id = 't1'`).run();
    expect(await assistantLastUsed(db, "c1")).toBeNull(); // a revoked key is not a channel
  });

  it("hands undelivered coach messages to the assistant, minus what was read, pushed or already delivered", async () => {
    const dayStart = new Date(Date.now() - 3600_000);
    await db.prepare(`INSERT INTO coach_messages (id, user_id, role, kind, body, data_json, dedupe_key, read_at) VALUES
      ('a1','c2','coach','nudge','נשארו 40 גרם חלבון\nיש לך כ-500 קלוריות','{"url":"/nutrition"}','protein:2026-12-07',NULL),
      ('a2','c2','coach','nudge','כוס מים?\nעד עכשיו','{}','water:2026-12-07:1','2026-12-07 10:00:00'),
      ('a3','c2','coach','nudge','חזה הודו\nx','{}','calories:2026-12-07',NULL),
      ('a4','c2','coach','chat','שיחה','{}',NULL,NULL)`).run();
    await db.prepare(`INSERT INTO assistant_actions (id, user_id, token_id, tool, kind, status, detail) VALUES ('d1','c2','t9','report_delivery','delivery','ok','calories via whatsapp')`).run();
    const c = await coordinationState(db, "c2", dayStart);
    expect(c.toDeliver).toEqual([{ eventId: "protein:2026-12-07", topic: "protein", title: "נשארו 40 גרם חלבון", body: "יש לך כ-500 קלוריות", url: "/nutrition", createdAt: expect.any(String), origin: "rules" }]); // origin: additive since 2026-12-19
  });
});

describe("Ministry of Health foods (Tzameret)", () => {
  it("imports by column name, both UTF-8 and Windows-1255, skipping impossible rows; search reaches it through the indexed filter", async () => {
    // @ts-ignore — plain .mjs script
    const { buildMohImport, decodeHebrew } = await import("../scripts/moh-import.mjs");
    const csv = [
      "smlmitzrach,shmmitzrach,english_name,protein,total_fat,carbohydrates,food_energy,total_dietary_fiber,total_sugars,alcohol",
      '1001,"לחם אחיד, פרוס",Bread uniform,8.5,2.1,49,248,3.1,4.2,0',
      '1002,שקשוקה,Shakshuka,6.1,7.9,4.5,116,1.2,2.9,0',
      '1003,"ג׳חנון",Jachnun,6.2,17,40,340,1.8,1.1,0',
      "1004,שגוי,Bad row,80,60,10,999,0,0,0",
    ].join("\n");
    // @ts-ignore — plain .mjs script
    const { parseMohUnits } = await import("../scripts/moh-import.mjs");
    const unitsCsv = "_id,smlyehida,shmyehida\n1,1,כוס\n2,2,כף\n3,3,פרוסה\n4,4,גרם\n5,5,יחידה בינונית";
    const foodUnitsCsv = "_id,mmitzrach,mida,mishkal\n1,1001,3,30\n2,1001,4,1\n3,1002,1,240\n4,1002,2,15\n5,1003,5,180\n6,9999,1,0";
    const units = parseMohUnits(unitsCsv, foodUnitsCsv);
    expect(units.error).toBeNull();
    expect(units.map.get("1001")).toEqual([{ label: "פרוסה", g: 30 }]); // "גרם" is not a household unit
    expect(units.map.get("1002")).toEqual([{ label: "כוס", g: 240 }, { label: "כף", g: 15 }]);
    expect(parseMohUnits("a,b\n1,2", foodUnitsCsv).error).toMatch(/not recognised/); // unknown layout → no units, no guessing
    const r = buildMohImport(csv, { units: units.map });
    expect(r.error).toBeNull();
    expect(r.withUnits).toBe(3);
    expect(r.imported).toBe(3);
    expect(r.skipped).toBe(1);
    // Windows-1255 export decodes to the same Hebrew
    const enc = new Map<string, number>([..."אבגדהוזחטיךכלםמןנסעףפץצקרשת"].map((ch, i) => [ch, 0xe0 + i]));
    const bytes = Uint8Array.from([..."שקשוקה"].map((ch) => enc.get(ch)!));
    expect(decodeHebrew(bytes)).toBe("שקשוקה");
    expect(buildMohImport("code,foo\n1,2").error).toMatch(/required columns/);
    for (const s of r.sql.trim().split("\n")) await db.prepare(s).run();
    const hits = await searchFoods(db, "c1", "לחם");
    expect(hits.some((h) => h.id === "moh_1001" && h.source === "MOH")).toBe(true);
    expect((await searchFoods(db, "c1", "שקשוקה"))[0]).toMatchObject({ id: "moh_1002", calories_per_100: 116, serving_g: 240, serving_label: "כוס" });
    expect(JSON.parse((await searchFoods(db, "c1", "שקשוקה"))[0].units as string)).toEqual([{ label: "כוס", g: 240 }, { label: "כף", g: 15 }]);
    // photo/text matching does not load the big table
    const { loadCandidateFoods } = await import("@/lib/repo/foods");
    expect((await loadCandidateFoods(db, "c1")).some((f) => f.source === "MOH")).toBe(false);
  });

  it("photo / text matching reaches Tzameret through the pre-filter (a dish only Tzameret knows is matched)", async () => {
    const { matchCandidates } = await import("@/lib/repo/foods");
    const { analyze } = await import("@/lib/food/analyze");
    const foods = await matchCandidates(db, "c1", ["ג׳חנון", "Jachnun"]);
    expect(foods.filter((f) => f.source === "MOH").length).toBeGreaterThan(0);
    expect(foods.filter((f) => f.source === "MOH").length).toBeLessThanOrEqual(300);
    const a = analyze([{ name_he: "ג׳חנון", name_en: "Jachnun", grams_low: 160, grams_high: 200, confidence: 0.8 } as never], foods, new Map(), "he");
    expect(a.items[0].match?.foodId).toBe("moh_1003");
    expect(a.items[0].match?.source).toBe("MOH");
  });
});

afterAll(async () => { await mf?.dispose(); });
