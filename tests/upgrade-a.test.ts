// Upgrade 7.12.2026, group A: protein + calories per meal with a next-meal hint,
// summaries that count every completed workout, typo-tolerant food search, reliability labels.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { nextMealProtein, totalsBySlot } from "@/lib/food/protein";
import { AUTO_MATCH_THRESHOLD, rankFoods, reliabilityOf, typoNear } from "@/lib/food/match";
import type { FoodRef } from "@/lib/food/calc";

let db: D1Database;
let mf: Miniflare;
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db }), getVar: () => undefined, runInBackground: async () => {} }));
vi.mock("@/lib/session", () => ({ getUserId: async () => null }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
const { workoutDates } = await import("@/lib/repo/workouts");

const item = (protein_g: number, calories_kcal: number) => ({ protein_g, calories_kcal });

describe("protein and calories per meal", () => {
  it("adds up each slot, rounds, and leaves unlogged slots empty", () => {
    const t = totalsBySlot([
      { meal_slot: "breakfast", items: [item(20.04, 300.4), item(5, 100)] },
      { meal_slot: "breakfast", items: [item(1, 10)] },
      { meal_slot: null, items: [item(3, 50)] }, // no slot → counted as a snack
    ]);
    expect(t.breakfast).toEqual({ protein: 26, kcal: 410 });
    expect(t.snack).toEqual({ protein: 3, kcal: 50 });
    expect(t.lunch).toBeNull();
    expect(t.dinner).toBeNull();
  });

  const none = { breakfast: null, lunch: null, snack: null, dinner: null };
  it("suggests the next main meal only, spreading what is left over the meals still ahead", () => {
    // 13:00, breakfast eaten, 90 g left → lunch and dinner ahead → 45 g for the next one (lunch)
    expect(nextMealProtein(90, 13 * 60, { ...none, breakfast: { protein: 30, kcal: 400 } })).toEqual({ slot: "lunch", grams: 45, mealsLeft: 2 });
    // 17:00: only dinner left → everything that remains, capped at 60
    expect(nextMealProtein(120, 17 * 60, none)).toEqual({ slot: "dinner", grams: 60, mealsLeft: 1 });
    // lunch already logged at 14:00 → dinner is next
    expect(nextMealProtein(40, 14 * 60, { ...none, lunch: { protein: 35, kcal: 600 } })?.slot).toBe("dinner");
  });
  it("stays quiet when the goal is (almost) met or the day is over", () => {
    expect(nextMealProtein(5, 9 * 60, none)).toBeNull();
    expect(nextMealProtein(-10, 9 * 60, none)).toBeNull();
    expect(nextMealProtein(80, 22 * 60 + 30, none)).toBeNull();
  });
});

describe("food search: spelling slips and reliability", () => {
  const f = (id: string, name: string, over: Partial<FoodRef> = {}) => ({ id, name, calories_per_100: 100, protein_per_100: 10, carbs_per_100: 1, fat_per_100: 1, ...over }) as FoodRef;
  const foods = [f("y", "יוגורט"), f("c", "קוטג׳ 5%"), f("ch", "חזה עוף"), f("b", "במבה")];

  it("one edit away counts on 4+ letter words; short words never", () => {
    expect(typoNear("יגורט", "יוגורט")).toBe(true); // missing letter
    expect(typoNear("יוגרוט", "יוגורט")).toBe(true); // swapped letters
    expect(typoNear("במבא", "במבה")).toBe(true);
    expect(typoNear("עוף", "אוף")).toBe(false); // 3 letters: too short to guess
    expect(typoNear("יוגורט", "קוטג")).toBe(false);
  });
  it("finds the food despite a typo, but never auto-selects on a typo alone", () => {
    const r = rankFoods("יגורט", foods);
    expect(r[0]?.food.id).toBe("y");
    expect(r[0].score).toBeLessThan(AUTO_MATCH_THRESHOLD);
    expect(rankFoods("יוגורט", foods)[0].score).toBeGreaterThan(r[0].score); // exact spelling still ranks higher
    expect(rankFoods("קומקום", foods)).toEqual([]);
  });
  it("labels every result with how much to trust it", () => {
    expect(reliabilityOf({ source: "MOH", verified: 0, user_id: null })).toBe("moh");
    expect(reliabilityOf({ source: "GENERIC_REF", verified: 1, user_id: null })).toBe("verified");
    expect(reliabilityOf({ source: "USDA", verified: 1, user_id: null })).toBe("usda");
    expect(reliabilityOf({ source: "OFF", verified: 0, user_id: "u1" })).toBe("external"); // a personal OFF scan is still external
    expect(reliabilityOf({ source: "USER", verified: 0, user_id: "u1" })).toBe("own");
    expect(reliabilityOf({ source: "GENERIC_REF", verified: 0, user_id: null })).toBe("estimate");
  });
});

describe("summaries count every completed workout (live D1)", () => {
  beforeAll(async () => {
    mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
    db = (await mf.getD1Database("DB")) as unknown as D1Database;
    const dir = path.join(__dirname, "../migrations");
    for (const file of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
      const stmts = fs.readFileSync(path.join(dir, file), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
      for (const s of stmts) await db.prepare(s).run();
    }
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('w1', 'w1@t', 'x'), ('w2', 'w2@t', 'x')`).run();
    const ins = (id: string, user: string, started: string, local: string | null, status = "COMPLETED") =>
      db.prepare(`INSERT INTO workouts (id, user_id, name, started_at, status, local_date) VALUES (?, ?, 'אימון', ?, ?, ?)`).bind(id, user, started, status, local).run();
    await ins("a", "w1", "2026-12-01T17:00:00.000Z", "2026-12-01");
    await ins("b", "w1", "2026-12-03T12:00:00.000Z", null); // older row without local_date — the bug
    await ins("c", "w1", "2026-12-04T12:00:00.000Z", null, "SKIPPED");
    await ins("d", "w1", "2026-11-01T12:00:00.000Z", null); // outside the range
    await ins("e", "w2", "2026-12-02T12:00:00.000Z", null); // another user
  }, 60_000);
  afterAll(async () => { await mf?.dispose(); });

  it("includes rows without local_date, excludes skipped, other users and other dates", async () => {
    expect(await workoutDates(db, "w1", "2026-11-30", "2026-12-06")).toEqual(["2026-12-01", "2026-12-03"]);
  });
});
