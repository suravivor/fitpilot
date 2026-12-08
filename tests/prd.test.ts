import { describe, expect, it } from "vitest";
import { hasTrend, MIN_TREND_DAYS } from "../src/lib/coach/weight";
import { mealsLeftToday, nextMealTarget, suggestMeals } from "../src/lib/coach/suggest";
import { maskEmail } from "../src/lib/privacy";
import { proteinBySlot } from "../src/lib/food/protein";
import { alcoholFor, energyFromMacros, isPlausiblePer100, manualMacrosConsistent, unitsFor } from "../src/lib/food/calc";
import { normName, similarEntries } from "../src/lib/food/duplicates";
import { applyDayOverride } from "../src/lib/repo/day-target";
import { safeNext } from "../src/lib/safe-next";
import { activationMessage, whatsappLink } from "../src/lib/connect/activation";
import { connectionStatus } from "../src/lib/connect/tokens";

describe("1.1 weight trend threshold", () => {
  it("needs two days with a weigh-in", () => {
    expect(MIN_TREND_DAYS).toBe(2);
    expect(hasTrend([{ date: "2026-12-01", kg: 79 }])).toBe(false);
    expect(hasTrend([{ date: "2026-12-01", kg: 79 }, { date: "2026-12-02", kg: 78.8 }])).toBe(true);
  });
});

describe("1.2 next-meal sizing", () => {
  it("sizes one meal as a share of what's left, by time of day", () => {
    expect(mealsLeftToday(9 * 60)).toBe(3);
    expect(mealsLeftToday(21 * 60)).toBe(1);
    // 1,730 kcal left at 13:00 → about 700 for the next meal, not 343
    expect(nextMealTarget(1730, 13 * 60)).toBe(692);
    expect(nextMealTarget(1730, 21 * 60)).toBe(1100); // capped: one meal never covers a whole day's gap
    expect(nextMealTarget(0, 12 * 60)).toBe(0);
  });
  it("scales combos toward the next-meal size", () => {
    const foods = new Map([
      ["gf_a", { id: "gf_a", name: "a", calories_per_100: 100, protein_per_100: 20, carbs_per_100: 0, fat_per_100: 2 }],
    ]);
    // no combo uses gf_a → empty, but the call must accept a target without throwing
    expect(suggestMeals(foods, { calories: 1730, protein: 158 }, "lunch", null, null, "he", 2, 692)).toEqual([]);
  });
});

describe("1.4 email masking", () => {
  it("never shows the full address", () => {
    expect(maskEmail("ravid@example.co.il")).toBe("r•••@e•••.co.il");
    expect(maskEmail("x")).toBe("•••");
    expect(maskEmail("owner@example.com")).not.toContain("owner");
  });
});

describe("4.1 protein by meal slot", () => {
  it("sums per slot and leaves empty slots as null", () => {
    const r = proteinBySlot([
      { meal_slot: "breakfast", items: [{ protein_g: 20 }, { protein_g: 12 }] },
      { meal_slot: "lunch", items: [{ protein_g: 45 }] },
      { meal_slot: null, items: [{ protein_g: 15 }] },
    ]);
    expect(r).toEqual({ breakfast: 32, lunch: 45, snack: 15, dinner: null });
  });
});

describe("2.2 units / 2.3 alcohol", () => {
  it("offers only units with a defined conversion", () => {
    expect(unitsFor({ serving_g: 330, serving_label: "בקבוק", units: '[{"label":"פחית","g":330},{"label":"","g":5},{"label":"x","g":-1}]' })).toEqual([
      { label: "בקבוק", g: 330 },
      { label: "פחית", g: 330 },
    ]);
    expect(unitsFor({ serving_g: null, serving_label: null, units: "not json" })).toEqual([]);
  });
  it("counts alcohol at 7 kcal/g without inflating carbs", () => {
    expect(energyFromMacros({ protein: 1.7, carbs: 11.9, fat: 0, alcohol: 12.9 })).toBeCloseTo(144.7, 0);
    expect(alcoholFor({ alcohol_per_100: 3.9 }, 330)).toBe(12.9);
    expect(alcoholFor({ alcohol_per_100: null }, 330)).toBeNull();
    // beer per 100 g is plausible once alcohol is counted
    expect(isPlausiblePer100({ calories_per_100: 43, protein_per_100: 0.5, carbs_per_100: 3.6, fat_per_100: 0, alcohol_per_100: 3.9 } as never)).toBe(true);
  });
  it("checks typed-in totals, and allows calories-only entries", () => {
    expect(manualMacrosConsistent({ calories: 145, protein: 1.7, carbs: 11.9, fat: 0, alcohol: 12.9 })).toBe(true);
    expect(manualMacrosConsistent({ calories: 145, protein: 1.7, carbs: 34, fat: 0 })).toBe(true); // old "alcohol as carbs" is still self-consistent
    expect(manualMacrosConsistent({ calories: 500, protein: 1, carbs: 1, fat: 1 })).toBe(false);
    expect(manualMacrosConsistent({ calories: 300, protein: 0, carbs: 0, fat: 0 })).toBe(true);
  });
});

describe("2.4 duplicate rule (shared by diary and Connect)", () => {
  const day = [{ meal_slot: "breakfast", logged_at: "2026-12-06T08:10:00Z", items: [{ food_item_id: "gf_doughnut", food_name: "סופגנייה (הערכת תמונה)", quantity: 80 }] }];
  it("flags the same food in the same slot", () => {
    expect(similarEntries([{ name: "סופגנייה" }], day, "breakfast")).toHaveLength(1);
    expect(similarEntries([{ foodId: "gf_doughnut", name: "x" }], day, "breakfast")).toHaveLength(1);
  });
  it("does not flag different foods or other slots", () => {
    expect(similarEntries([{ name: "תפוח" }], day, "breakfast")).toHaveLength(0);
    expect(similarEntries([{ name: "סופגנייה" }], day, "dinner")).toHaveLength(0);
    expect(normName("  Cottage (5%)!! ")).toBe("cottage");
  });
});

describe("2.6 one-day target", () => {
  const t = { calories_kcal: 2200, protein_g: 150, carbs_g: 230, fat_g: 70 };
  it("changes calories for the day, keeps protein/fat, adjusts carbs", () => {
    const r = applyDayOverride(t, { local_date: "2026-12-06", calories_kcal: 1900 })!;
    expect(r.calories_kcal).toBe(1900);
    expect(r.protein_g).toBe(150);
    expect(r.fat_g).toBe(70);
    expect(r.carbs_g).toBe(168);
    expect(r.dayOverride).toEqual({ calories: 1900, base: 2200 });
    expect(applyDayOverride(t, null)).toBe(t);
  });
});

describe("6.1 Connect UX helpers", () => {
  it("allowlists `next` and blocks open redirects", () => {
    expect(safeNext("/connect")).toBe("/connect");
    expect(safeNext("%2Fconnect")).toBe("/connect");
    for (const bad of ["//evil.com", "/\\evil.com", "\\\\evil.com", "%2F%2Fevil.com", "%5C%5Cevil.com", "https://evil.com", "javascript:alert(1)", "/admin", "/connect?x=1", "/connect\n", null, ""]) {
      expect(safeNext(bad as string)).toBe("/");
    }
  });
  it("activation message is short and never carries a key", () => {
    const m = activationMessage("https://fitpilot.pages.dev/");
    expect(m).toContain("https://fitpilot.pages.dev/connect/guide");
    expect(m).toContain('"FitPilot"');
    expect(m).toContain("get_briefing");
    expect(m).toContain("assistant_guidance");
    expect(m).not.toMatch(/fpc_|Bearer|Authorization/);
    expect(m.split("\n")).toHaveLength(3);
    expect(whatsappLink(m)).toMatch(/^https:\/\/wa\.me\/\?text=/);
  });
  it("derives connection state from stored columns only", () => {
    const now = new Date("2026-12-06T10:00:00Z");
    expect(connectionStatus({ expires_at: "2027-01-01T00:00:00Z", last_used_at: null, revoked_at: null }, now)).toBe("waiting");
    expect(connectionStatus({ expires_at: "2027-01-01T00:00:00Z", last_used_at: "2026-12-06T09:00:00Z", revoked_at: null }, now)).toBe("verified");
    expect(connectionStatus({ expires_at: "2026-12-01T00:00:00Z", last_used_at: "x", revoked_at: null }, now)).toBe("expired");
    expect(connectionStatus({ expires_at: "2027-01-01T00:00:00Z", last_used_at: null, revoked_at: "2026-12-05" }, now)).toBe("revoked");
  });
});

import { changedFields, sameEntry, type EntrySnapshot } from "../src/lib/entry-edit";
import { deliveredByAssistant } from "../src/lib/coach/coordination";
import { overallReadiness, sleepAdjustment } from "../src/lib/training/progression";
import { PROPOSE_TOOLS, REPORT_TOOLS } from "../src/lib/connect/registry";
import { ALL_SCOPES } from "../src/lib/connect/scopes";
import { RECOMMENDED_SCOPES } from "../src/lib/connect/tokens";

describe("3.3/3.4 entry edits", () => {
  const before: EntrySnapshot = { name: "קוטג'", grams: 250, unitLabel: null, unitCount: null, calories: 230, protein: 27, carbs: 9, fat: 12.5, alcohol: null, mealSlot: "breakfast", date: "2026-12-06", foodId: "gf_cottage_5" };
  it("detects exactly what changed, and conflicts on any drift", () => {
    expect(changedFields(before, { ...before, grams: 200, calories: 184 })).toEqual(["grams", "calories"]);
    expect(sameEntry(before, { ...before })).toBe(true);
    expect(sameEntry(before, { ...before, protein: 26.9 })).toBe(false);
    expect(changedFields(before, { ...before, mealSlot: "lunch" })).toEqual(["mealSlot"]);
  });
  it("exposes no delete/date/target/plan tools; every write tool is a proposal", () => {
    const names = [...PROPOSE_TOOLS, ...REPORT_TOOLS].map((t) => t.name).join(" ");
    expect(names).not.toMatch(/delete|remove|date|target|plan|profile|setting|scope/);
    expect(PROPOSE_TOOLS.filter((t) => t.kind === "edit_entry").map((t) => t.name).sort()).toEqual(["propose_edit_entry", "propose_fix_amount", "propose_move_entry"]);
    expect(PROPOSE_TOOLS.every((t) => t.scope.startsWith("propose:"))).toBe(true);
    expect(RECOMMENDED_SCOPES).toEqual([...ALL_SCOPES]);
  });
});

describe("addendum: coordination", () => {
  it("skips coach events the assistant already delivered today", () => {
    expect(deliveredByAssistant("protein:2026-12-06", ["protein"])).toBe(true);
    expect(deliveredByAssistant("morning:2026-12-06", ["morning_brief"])).toBe(true);
    expect(deliveredByAssistant("water:2026-12-06", ["water"])).toBe(true);
    expect(deliveredByAssistant("workout:2026-12-06", ["protein"])).toBe(false);
    expect(deliveredByAssistant("evening:2026-12-06", [])).toBe(false);
  });
});

describe("6.5 readiness with sleep", () => {
  it("only reported sleep changes the score", () => {
    expect(sleepAdjustment(null)).toBe(0);
    expect(sleepAdjustment(5.5)).toBe(-10);
    expect(sleepAdjustment(6.5)).toBe(-4);
    expect(sleepAdjustment(7.5)).toBe(0);
    expect(overallReadiness([], 0, null)).toBe(85);
    expect(overallReadiness([], 0, null, 5.5)).toBe(75);
    expect(overallReadiness(["fatigued"], 3, 2, 5.5)).toBe(95 - 12 - 8 - 5 - 10);
  });
});

describe("6.1 Instinct-first connection", () => {
  it("default connection is named Instinct and gets the recommended permissions without asking", async () => {
    const t = await import("../src/lib/connect/tokens");
    const s = await import("../src/lib/connect/scopes");
    expect(t.DEFAULT_CONNECTION_NAME).toBe("Instinct");
    for (const sc of [...s.READ_SCOPES, ...s.PROPOSE_SCOPES, ...s.REPORT_SCOPES]) expect(t.RECOMMENDED_SCOPES).toContain(sc);
  });
  it("activation message never contains a key and names the Vault item", async () => {
    const { activationMessage } = await import("../src/lib/connect/activation");
    const m = activationMessage("https://fitpilot.pages.dev");
    expect(m).not.toMatch(/fpc_/);
    expect(m).toContain('"FitPilot"');
  });
});

describe("landing CMS", () => {
  it("links: internal, anchor, https and mailto only", async () => {
    const { isSafeHref } = await import("../src/lib/landing/schema");
    for (const ok of ["/signup", "/connect", "#faq", "https://example.com/x", "mailto:a@b.co"]) expect(isSafeHref(ok)).toBe(true);
    for (const bad of ["javascript:alert(1)", "//evil.com", "/\\evil.com", "http://x.com", "data:text/html,1", "/%2f%2fevil", "https://u:p@x.com", " "]) expect(isSafeHref(bad)).toBe(false);
  });
  it("rejects markup in text and unsafe links in content", async () => {
    const { landingSchema, DEFAULT_LANDING } = await import("../src/lib/landing/schema");
    const c = structuredClone(DEFAULT_LANDING);
    expect(landingSchema.safeParse(c).success).toBe(true);
    c.hero.title = "<script>alert(1)</script>";
    expect(landingSchema.safeParse(c).success).toBe(false);
    const d = structuredClone(DEFAULT_LANDING);
    d.hero.primaryCta.href = "javascript:alert(1)";
    expect(landingSchema.safeParse(d).success).toBe(false);
  });
  it("broken or partial content falls back per section; page never empty", async () => {
    const { normalizeLanding, DEFAULT_LANDING, SECTION_KEYS } = await import("../src/lib/landing/schema");
    expect(normalizeLanding(null)).toEqual(DEFAULT_LANDING);
    const n = normalizeLanding({ hero: { ...DEFAULT_LANDING.hero, title: "כותרת חדשה" }, faq: "broken", order: ["faq", "nope", "hero"] });
    expect(n.hero.title).toBe("כותרת חדשה");
    expect(n.faq).toEqual(DEFAULT_LANDING.faq);
    expect(n.order.slice(0, 2)).toEqual(["faq", "hero"]);
    expect(n.order.length).toBe(SECTION_KEYS.length);
  });
  it("public view hides hidden sections and 'in development' items; defaults carry no feasibility wording", async () => {
    const { publicView, DEFAULT_LANDING } = await import("../src/lib/landing/schema");
    const c = structuredClone(DEFAULT_LANDING);
    c.features.items[0].status = "dev";
    c.faq.visible = false;
    c.instinct.status = "dev";
    const v = publicView(c);
    expect(v.features.items.find((i) => i.id === c.features.items[0].id)).toBeUndefined();
    expect(v.sections).not.toContain("faq");
    expect(v.sections).not.toContain("instinct");
    expect(v.sections).not.toContain("notice");
    const all = JSON.stringify(DEFAULT_LANDING);
    expect(all).not.toMatch(/היתכנות|עדיין לא זמין/);
  });
});

describe("scope upgrade for an existing connection", () => {
  it("only the three approved permissions can be added, all of them recommended", async () => {
    const s = await import("../src/lib/connect/scopes");
    const t = await import("../src/lib/connect/tokens");
    expect([...s.UPGRADE_SCOPES].sort()).toEqual(["propose:context", "propose:edit", "report:delivery"]);
    for (const sc of s.UPGRADE_SCOPES) expect(t.RECOMMENDED_SCOPES).toContain(sc);
  });
});
