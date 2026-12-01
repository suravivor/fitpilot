import { describe, expect, it } from "vitest";
import { macrosFor, isPlausiblePer100, roundGrams } from "@/lib/food/calc";
import { normalize, rankFoods } from "@/lib/food/match";
import { analyze, naiveSplit, parseDetection } from "@/lib/food/analyze";
import { calculateBaselinePlan } from "@/lib/nutrition";
import { seedFoods } from "./helpers";

const foods = seedFoods();

describe("food seed", () => {
  it("loads all reference foods with plausible values", () => {
    expect(foods.length).toBeGreaterThan(100);
    // Alcoholic drinks get calories from alcohol (7 kcal/g), which is not a macro.
    for (const f of foods.filter((x) => !["gf_wine_red", "gf_beer"].includes(x.id))) expect(isPlausiblePer100(f), f.id).toBe(true);
  });
});

describe("deterministic macros", () => {
  it("scales per-100g values exactly", () => {
    const chicken = foods.find((f) => f.id === "gf_chicken_breast_cooked")!;
    expect(macrosFor(chicken, 150)).toEqual({ calories: 248, protein: 46.5, carbs: 0, fat: 5.4 });
    expect(macrosFor(chicken, 0).calories).toBe(0);
  });
  it("rounds grams to friendly steps", () => {
    expect(roundGrams(163)).toBe(160);
    expect(roundGrams(47)).toBe(45);
    expect(roundGrams(7.4)).toBe(7);
  });
});

describe("Hebrew-aware matching", () => {
  it("normalises geresh and final letters", () => {
    expect(normalize("קוטג׳")).toBe(normalize("קוטג'"));
    expect(normalize("לחם")).toBe("לחמ");
  });
  it.each([
    ["חזה עוף בגריל", "gf_chicken_breast_cooked"],
    ["קוטג'", "gf_cottage_5"],
    ["אורז לבן", "gf_rice_white_cooked"],
    ["טחינה", "gf_tahini_prepared"],
    ["סלט ירקות", "gf_veg_salad"],
    ["פיתה", "gf_pita"],
    ["chicken breast", "gf_chicken_breast_cooked"],
    ["החומוס", "gf_hummus_spread"],
  ])("%s → %s", (q, id) => {
    expect(rankFoods(q, foods, 3)[0]?.food.id).toBe(id);
  });
});

describe("vision output parsing", () => {
  it("accepts fenced JSON and drops malformed items instead of failing", () => {
    const raw = "Here you go:\n```json\n{\"is_food\":true,\"items\":[{\"name_he\":\"חזה עוף\",\"grams_low\":150,\"grams_high\":180,\"confidence\":0.8},{\"name_he\":\"\",\"grams_low\":\"x\"},{\"name_he\":\"אורז\",\"grams_low\":200,\"grams_high\":120}]}\n```";
    const p = parseDetection(raw)!;
    expect(p.isFood).toBe(true);
    expect(p.items).toHaveLength(2);
    expect(p.items[1]).toMatchObject({ grams_low: 120, grams_high: 200 }); // swapped range fixed
  });
  it("returns null for non-JSON", () => {
    expect(parseDetection("I see a plate of food")).toBeNull();
  });
});

describe("analysis pipeline", () => {
  const detected = [
    { name_he: "חזה עוף", name_en: "chicken breast", preparation: "grilled", grams_low: 140, grams_high: 200, confidence: 0.85 },
    { name_he: "אורז לבן", name_en: "white rice", preparation: null, grams_low: 150, grams_high: 170, confidence: 0.8 },
    { name_he: "טחינה", name_en: "tahini", preparation: null, grams_low: 20, grams_high: 40, confidence: 0.6 },
    { name_he: "סלט ירקות", name_en: "salad", preparation: null, grams_low: 100, grams_high: 140, confidence: 0.7 },
    { name_he: "קובה סלק", name_en: "beet kubbeh soup", preparation: null, grams_low: 250, grams_high: 350, confidence: 0.5 },
  ];
  const a = analyze(detected, foods, new Map(), "he");
  it("returns separate items, each matched and computed from the database", () => {
    expect(a.items).toHaveLength(5);
    expect(a.items[0].match?.foodId).toBe("gf_chicken_breast_cooked");
    expect(a.items[0].macros).toEqual(macrosFor(foods.find((f) => f.id === "gf_chicken_breast_cooked")!, a.items[0].grams));
  });
  it("never invents values for unmatched foods", () => {
    const kubbeh = a.items[4];
    expect(kubbeh.match).toBeNull();
    expect(kubbeh.macros).toBeNull();
    expect(kubbeh.confidence).toBe("LOW");
    expect(a.unmatchedCount).toBe(1);
  });
  it("asks one focused question about the widest calorie range", () => {
    expect(a.clarification?.itemKey).toBe("i0");
    expect(a.clarification?.question).toContain("140–200");
  });
  it("uses the user's correction (food + typical grams) without changing reference data", () => {
    const corr = new Map([[normalize("קובה סלק"), { detected_key: normalize("קובה סלק"), food_item_id: "gf_lentils_cooked", food_name: "x", typical_grams: 300, times: 3 }]]);
    const b = analyze([detected[4]], foods, corr, "he");
    expect(b.items[0].match?.fromCorrection).toBe(true);
    expect(b.items[0].grams).toBe(300);
  });
  it("text fallback splits a Hebrew description and uses servings", () => {
    const items = naiveSplit("2 ביצים, פיתה וכף טחינה");
    const res = analyze(items, foods, new Map(), "he");
    expect(res.items.map((i) => i.match?.foodId)).toEqual(["gf_egg_whole", "gf_pita", "gf_tahini_prepared"]);
    expect(res.items[0].grams).toBe(100); // 2 × 50 g
  });
});

describe("onboarding targets", () => {
  it("Mifflin-St Jeor with a capped deficit and explanation", () => {
    const p = calculateBaselinePlan({ weightKg: 80, heightCm: 180, age: 30, sex: "male", goalType: "weight_loss", activityLevel: "moderate" });
    expect(p.bmr).toBe(1780);
    expect(p.tdee).toBe(2759);
    expect(p.calories).toBe(2210); // 20% deficit (552) → rounded to 10
    expect(p.protein).toBe(160);
    expect(p.steps).toHaveLength(5);
  });
});
