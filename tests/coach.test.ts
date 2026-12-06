import { describe, expect, it } from "vitest";
import { addDays, inWindow, localDate, localTime, weekStart } from "@/lib/time";
import { dailyWeights, trendSeries, weeklyRate } from "@/lib/coach/weight";
import { analyzeWeek, safetyFloor } from "@/lib/coach/adaptive";
import { dailyPlan, evaluateNudges } from "@/lib/coach/rules";
import { memoryCommand, safetyReply } from "@/lib/coach/chat";
import type { Snapshot } from "@/lib/coach/snapshot";
import { e1rm, recommendNext } from "@/lib/training/progression";

describe("timezone-correct days (the 1.x UTC bug)", () => {
  it("01:30 in Israel is already the new day", () => {
    const d = new Date("2026-12-01T23:30:00Z"); // 01:30 IST (UTC+2)
    expect(localDate(d, "Asia/Jerusalem")).toBe("2026-12-02");
    expect(d.toISOString().slice(0, 10)).toBe("2026-12-01"); // what 1.x used
  });
  it("handles Israeli summer time (UTC+3)", () => {
    expect(localTime(new Date("2026-07-01T05:00:00Z"), "Asia/Jerusalem")).toBe("08:00");
    expect(localTime(new Date("2026-12-01T05:00:00Z"), "Asia/Jerusalem")).toBe("07:00");
  });
  it("week starts on Sunday; quiet hours wrap midnight", () => {
    expect(weekStart("2026-12-03")).toBe("2026-11-29");
    expect(inWindow(23 * 60, 22 * 60, 7 * 60)).toBe(true);
    expect(inWindow(6 * 60, 22 * 60, 7 * 60)).toBe(true);
    expect(inWindow(12 * 60, 22 * 60, 7 * 60)).toBe(false);
  });
});

describe("weight trend", () => {
  it("needs ≥4 weigh-ins over ≥7 days, and measures slope", () => {
    const w = dailyWeights([0, 3, 7, 10, 14].map((i) => ({ measured_at: addDays("2026-11-10", i), value_kg: 80 - i * 0.1 })));
    expect(weeklyRate(w.slice(0, 3), "2026-11-24")).toBeNull();
    expect(weeklyRate(w, "2026-11-24")!.kgPerWeek).toBeCloseTo(-0.7, 1);
    expect(trendSeries(w).at(-1)!.trend).toBeGreaterThan(78.6); // smoothed lags the raw value
  });
});

function snap(over: Partial<Snapshot> = {}): Snapshot {
  const today = "2026-12-04"; // Friday
  return {
    userId: "u1", locale: "he", tz: "Asia/Jerusalem", name: "דנה", now: new Date("2026-12-04T13:00:00Z"), today, minutes: 15 * 60 + 30, weekday: 5,
    goal: { goal_type: "weight_loss" } as Snapshot["goal"],
    target: { calories_kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60 } as Snapshot["target"],
    todayTotals: { calories: 900, protein: 40, carbs: 100, fat: 30 }, todayMeals: 2, lastMealMinutesAgo: 120,
    days14: [], loggedDays7: 5, avgProtein7: 120, avgCalories7: 1900, weights: [],
    trend: { latest: 80, trend: 80, kgPerWeek: null, lastWeighIn: "2026-12-01", daysSinceWeighIn: 3 },
    plan: null, nextDay: null, trainingDaysPerWeek: 3, workoutsThisWeek: 1, workoutToday: false, lastWorkoutDate: "2026-12-01", workoutDates: ["2026-12-01"],
    consecutiveTrainingDays: 0, habitsToday: null, waterGoalMl: 2500,
    settings: { proactive_coaching_enabled: 1, notifications_enabled: 1, quiet_hours_start: null, quiet_hours_end: null, workout_reminders: 1, nutrition_reminders: 1, checkin_reminders: 1, user_id: "u1", morning_time: "08:00", evening_time: "21:00" } as Snapshot["settings"],
    commitments: [], memory: [], profile: { age: 30, height_cm: 170, sex: "female", activity_level: "light", dietary_prefs: null, allergies: null },
    ...over,
  };
}
const x = { suggestions: [{ key: "k", name: "קוטג'", macros: { calories: 240, protein: 28, carbs: 4, fat: 12 } }], suggestionContext: null, pendingApproval: false, checkinDoneThisWeek: false };

describe("coach rules", () => {
  it("afternoon protein gap → one nudge with a real suggestion and a daily dedupe key", () => {
    const ev = evaluateNudges(snap(), x);
    const p = ev.find((e) => e.dedupeKey === "protein:2026-12-04")!;
    expect(p.body).toContain("קוטג'");
    expect(p.title).toContain("110");
  });
  it("Friday + behind on workouts → respectful accountability once a week", () => {
    const a = evaluateNudges(snap({ minutes: 11 * 60, workoutsThisWeek: 0 }), x).find((e) => e.kind === "accountability")!;
    expect(a.dedupeKey).toBe("accountability:2026-11-29");
    expect(a.body).not.toMatch(/אכזבת|נכשלת|חייב/);
  });
  it("morning brief only inside its window", () => {
    expect(evaluateNudges(snap({ minutes: 8 * 60 + 10 }), x).some((e) => e.kind === "morning")).toBe(true);
    expect(evaluateNudges(snap({ minutes: 12 * 60 }), x).some((e) => e.kind === "morning")).toBe(false);
  });
  it("no evening summary when nothing was logged", () => {
    expect(evaluateNudges(snap({ minutes: 21 * 60 + 5, todayMeals: 0 }), x).some((e) => e.kind === "evening")).toBe(false);
  });
  it("over target → no shaming, no compensation", () => {
    const plan = dailyPlan(snap({ todayTotals: { calories: 2400, protein: 160, carbs: 250, fat: 80 }, minutes: 20 * 60 }), x);
    expect(plan.focus.kind).toBe("over");
    expect(plan.focus.body).toContain("בלי לפצות");
  });
  it("4+ training days in a row → recovery focus", () => {
    expect(dailyPlan(snap({ consecutiveTrainingDays: 4 }), x).focus.kind).toBe("recovery");
  });
});

describe("adaptive weekly check-in", () => {
  const days = Array.from({ length: 14 }, (_, i) => ({ date: addDays("2026-11-21", i), meals: 3, calories: 2000, protein: 140, carbs: 200, fat: 60 }));
  const weights = [0, 2, 4, 7, 9, 11, 13].map((i) => ({ date: addDays("2026-11-21", i), kg: 80 })); // flat while goal is loss
  it("insufficient data → no proposal", () => {
    const a = analyzeWeek(snap({ days14: days.slice(0, 4), weights: [] }));
    expect(a.quality).not.toBe("good");
    expect(a.proposal).toBeNull();
  });
  it("good data, too slow → moderate cut, capped at 250 kcal", () => {
    const a = analyzeWeek(snap({ days14: days, weights, trend: { ...snap().trend, trend: 80 } }));
    expect(a.quality).toBe("good");
    expect(a.pace).toBe("too_slow");
    expect(a.proposal!.calories).toBe(1750);
    expect(a.proposal!.protein).toBe(150);
  });
  it("never proposes below the safety floor", () => {
    const low = days.map((d) => ({ ...d, calories: 1300 }));
    const a = analyzeWeek(snap({ days14: low, weights, target: { calories_kcal: 1300, protein_g: 110, carbs_g: 120, fat_g: 45 } as Snapshot["target"] }));
    expect(a.proposal == null || a.proposal.calories >= safetyFloor("female", null)).toBe(true);
  });
});

describe("chat safety", () => {
  it("red flags get a fixed referral, never the model", () => {
    expect(safetyReply("יש לי כאב בחזה כשאני מתאמן", "he")).toContain("101");
    expect(safetyReply("אני מקיא אחרי שאני אוכל, להקיא זה בסדר?", "he")).toContain("1201");
    expect(safetyReply("כמה חלבון נשאר לי?", "he")).toBeNull();
  });
  it("'remember that…' is stored as memory", () => {
    expect(memoryCommand("תזכור שאני לא אוכל בשר בצהריים")).toBe("אני לא אוכל בשר בצהריים");
    expect(memoryCommand("מה לאכול?")).toBeNull();
  });
});

describe("training progression", () => {
  const sets = (w: number, reps: number[], rir: number | null = 2) => reps.map((r) => ({ weight_kg: w, reps: r, rir, set_type: "normal" }));
  it("Epley e1RM", () => expect(e1rm(100, 5)).toBe(116.7));
  it("top of range on all sets with RIR → add load, restart at bottom", () => {
    expect(recommendNext(sets(60, [12, 12, 12]), [], 8, 12, "barbell")).toMatchObject({ kind: "increase_load", weight: 62.5, reps: 8 });
  });
  it("inside the range → add a rep", () => {
    expect(recommendNext(sets(60, [10, 9, 9]), [], 8, 12, "barbell")).toMatchObject({ kind: "add_reps", weight: 60, reps: 10 });
  });
  it("performance drop ≥5% near failure → reduce load", () => {
    expect(recommendNext(sets(60, [6, 5, 5], 0), sets(60, [10, 10, 9]), 8, 12, "barbell").kind).toBe("reduce_load");
  });
  it("warm-up sets are ignored", () => {
    const s = [{ weight_kg: 20, reps: 15, rir: 5, set_type: "warmup" }];
    expect(recommendNext(s, [], 8, 12, "barbell").kind).toBe("first_time");
  });
});
