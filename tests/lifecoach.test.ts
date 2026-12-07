// Life Coach acceptance tests (PRD 16.1 §ז): opening measurements, the unified weekly
// event, the Fri/Sat rule, no duplicate reminders, and respected "later" / "not this week".
import { describe, expect, it } from "vitest";
import { lifeCoachState, type LifeCoachInput } from "@/lib/coach/lifecoach";
import { dailyPlan, evaluateNudges, type Extras } from "@/lib/coach/rules";
import { measureFeedback } from "@/lib/coach/measure-feedback";
import type { Snapshot } from "@/lib/coach/snapshot";

// Israel winter: UTC+2. 2026-12-06 is a Sunday.
const at = (iso: string) => new Date(iso);
function input(over: Partial<LifeCoachInput> = {}): LifeCoachInput {
  return {
    now: at("2026-12-06T08:00:00Z"),
    today: "2026-12-06",
    checkinDay: 0,
    signupAt: at("2026-11-01T08:00:00Z"),
    signupLocal: "2026-11-01",
    firstWeightAt: at("2026-11-01T08:05:00Z"),
    firstWaistAt: at("2026-11-01T08:06:00Z"),
    firstWeightLocal: "2026-11-01",
    firstWaistLocal: "2026-11-01",
    lastWeightDate: "2026-11-29",
    lastWaistDate: "2026-11-29",
    checkinDoneThisCycle: false,
    snoozeUntil: null,
    skippedCycle: null,
    ...over,
  };
}

describe("opening measurements (first 48h)", () => {
  const signup = at("2026-12-07T08:00:00Z"); // Monday 10:00 local
  const fresh = (hours: number, over: Partial<LifeCoachInput> = {}) =>
    lifeCoachState(input({ now: new Date(signup.getTime() + hours * 3_600_000), today: "2026-12-07", signupAt: signup, signupLocal: "2026-12-07", firstWeightAt: null, firstWaistAt: null, firstWeightLocal: null, firstWaistLocal: null, lastWeightDate: null, lastWaistDate: null, ...over }));

  it("asks at signup, ~12h, ~24h and once more before 48h", () => {
    expect(fresh(0.1).baseline.slot).toBe(0);
    expect(fresh(13).baseline.slot).toBe(1);
    expect(fresh(25).baseline.slot).toBe(2);
    expect(fresh(41).baseline.slot).toBe(3);
    expect(fresh(0.1).prompt).toEqual({ mode: "baseline", needWeight: true, needWaist: true });
  });
  it("after 48 hours the opening sequence ends for good", () => {
    const s = fresh(49);
    expect(s.baseline.active).toBe(false);
    expect(s.baseline.slot).toBeNull();
  });
  it("one value entered → asks only for the missing one", () => {
    const s = fresh(13, { firstWeightAt: signup, firstWeightLocal: "2026-12-07", lastWeightDate: "2026-12-07" });
    expect(s.baseline.active).toBe(true);
    expect(s.prompt).toEqual({ mode: "baseline", needWeight: false, needWaist: true });
  });
  it("both entered → stops immediately", () => {
    const s = fresh(13, { firstWeightAt: signup, firstWaistAt: signup, firstWeightLocal: "2026-12-07", firstWaistLocal: "2026-12-07" });
    expect(s.baseline.active).toBe(false);
    expect(s.prompt).toBeNull();
  });
  it("'later' is respected", () => {
    const s = fresh(13, { snoozeUntil: new Date(signup.getTime() + 20 * 3_600_000) });
    expect(s.snoozed).toBe(true);
    expect(s.prompt).toBeNull();
  });
});

describe("Fri/Sat opening → skip the next Sunday only", () => {
  // Signup Friday 2026-12-04 10:00 local; both measurements the same day.
  const fri = { signupAt: at("2026-12-04T08:00:00Z"), signupLocal: "2026-12-04", firstWeightAt: at("2026-12-04T08:10:00Z"), firstWaistAt: at("2026-12-04T09:00:00Z"), firstWeightLocal: "2026-12-04", firstWaistLocal: "2026-12-04", lastWeightDate: "2026-12-04", lastWaistDate: "2026-12-04" };
  it("Sunday right after: the weekly event is skipped", () => {
    const s = lifeCoachState(input({ ...fri }));
    expect(s.weekly.skipped).toBe(true);
    expect(s.weekly.skipReason).toBe("opening_measurements");
    expect(s.weekly.open).toBe(false);
  });
  it("Saturday completion skips too", () => {
    const s = lifeCoachState(input({ ...fri, firstWaistAt: at("2026-12-05T08:00:00Z"), firstWaistLocal: "2026-12-05", lastWaistDate: "2026-12-05" }));
    expect(s.weekly.skipped).toBe(true);
  });
  it("the following Sunday runs normally (day unchanged, not skipped forever)", () => {
    const s = lifeCoachState(input({ ...fri, now: at("2026-12-13T08:00:00Z"), today: "2026-12-13" }));
    expect(s.weekly.eventDate).toBe("2026-12-13");
    expect(s.weekly.skipped).toBe(false);
    expect(s.weekly.open).toBe(true);
    expect(s.weekly.needWeight && s.weekly.needWaist).toBe(true);
  });
  it("only one value on Friday → Sunday asks only for the missing one", () => {
    const s = lifeCoachState(input({ ...fri, firstWaistAt: null, firstWaistLocal: null, lastWaistDate: null }));
    expect(s.weekly.skipped).toBe(false);
    expect(s.weekly.open).toBe(true);
    expect(s.prompt).toEqual({ mode: "weekly", needWeight: false, needWaist: true });
  });
  it("Thursday completion is not skipped (not a near-duplicate)", () => {
    const s = lifeCoachState(input({ ...fri, signupAt: at("2026-12-03T08:00:00Z"), signupLocal: "2026-12-03", firstWeightAt: at("2026-12-03T08:10:00Z"), firstWaistAt: at("2026-12-03T08:20:00Z"), firstWeightLocal: "2026-12-03", firstWaistLocal: "2026-12-03", lastWeightDate: "2026-12-03", lastWaistDate: "2026-12-03" }));
    expect(s.weekly.skipped).toBe(false);
  });
});

describe("weekly event", () => {
  it("default is Sunday; one event, asks only what's missing", () => {
    const s = lifeCoachState(input());
    expect(s.weekly.isEventDay).toBe(true);
    expect(s.weekly.open).toBe(true);
    expect(s.prompt).toEqual({ mode: "weekly", needWeight: true, needWaist: true });
    const weighedFri = lifeCoachState(input({ lastWeightDate: "2026-12-04" }));
    expect(weighedFri.weekly.needWeight).toBe(false);
    expect(weighedFri.weekly.needWaist).toBe(true);
  });
  it("the user can choose another day", () => {
    const wed = lifeCoachState(input({ checkinDay: 3, now: at("2026-12-09T08:00:00Z"), today: "2026-12-09" }));
    expect(wed.weekly.eventDate).toBe("2026-12-09");
    expect(wed.weekly.open).toBe(true);
    const sun = lifeCoachState(input({ checkinDay: 3 }));
    expect(sun.weekly.isEventDay).toBe(false);
  });
  it("at most one follow-up (the next day), then nothing", () => {
    expect(lifeCoachState(input({ now: at("2026-12-07T08:00:00Z"), today: "2026-12-07" })).weekly.open).toBe(true);
    expect(lifeCoachState(input({ now: at("2026-12-08T08:00:00Z"), today: "2026-12-08" })).weekly.open).toBe(false);
  });
  it("done or 'not this week' → closed", () => {
    expect(lifeCoachState(input({ checkinDoneThisCycle: true })).weekly.open).toBe(false);
    const skip = lifeCoachState(input({ skippedCycle: "2026-12-06" }));
    expect(skip.weekly.open).toBe(false);
    expect(skip.weekly.skipReason).toBe("user");
    // Next week is unaffected.
    expect(lifeCoachState(input({ skippedCycle: "2026-12-06", now: at("2026-12-13T08:00:00Z"), today: "2026-12-13" })).weekly.open).toBe(true);
  });
  it("a user who joined after the event day is not asked about that week", () => {
    const s = lifeCoachState(input({ now: at("2026-12-07T09:00:00Z"), today: "2026-12-07", signupAt: at("2026-12-07T08:00:00Z"), signupLocal: "2026-12-07" }));
    expect(s.weekly.open).toBe(false);
  });
});

// ── Rules integration: nudges and home ──
function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    userId: "u1", locale: "he", tz: "Asia/Jerusalem", name: null, now: at("2026-12-06T08:00:00Z"), today: "2026-12-06", minutes: 10 * 60, weekday: 0,
    goal: null, target: null, todayTotals: { calories: 0, protein: 0, carbs: 0, fat: 0 }, todayMeals: 0, lastMealMinutesAgo: null,
    days14: [], loggedDays7: 0, avgProtein7: null, avgCalories7: null, weights: [],
    trend: { latest: 80, trend: null, kgPerWeek: null, lastWeighIn: "2026-11-25", daysSinceWeighIn: 11 },
    plan: null, nextDay: null, trainingDaysPerWeek: null, workoutsThisWeek: 0, workoutToday: false, lastWorkoutDate: null, workoutDates: [],
    consecutiveTrainingDays: 0, habitsToday: null, waterGoalMl: 2500,
    settings: { proactive_coaching_enabled: 1, notifications_enabled: 1, quiet_hours_start: null, quiet_hours_end: null, workout_reminders: 1, nutrition_reminders: 1, checkin_reminders: 1, user_id: "u1", morning_time: "08:00", evening_time: "21:00" } as Snapshot["settings"],
    commitments: [], memory: [], profile: { age: 30, height_cm: 170, sex: "female", activity_level: "light", dietary_prefs: null, allergies: null },
    ...over,
  } as Snapshot;
}
const xWith = (lc: ReturnType<typeof lifeCoachState> | null): Extras => ({ suggestions: [], suggestionContext: null, pendingApproval: false, checkinDoneThisWeek: false, lifeCoach: lc });

describe("coach rules with Life Coach", () => {
  it("event morning: ONE weekly event, no separate weigh-in nudge, generic wording", () => {
    const ev = evaluateNudges(snap({ minutes: 9 * 60 + 30 }), xWith(lifeCoachState(input())));
    const weekly = ev.filter((e) => e.kind === "weekly");
    expect(weekly).toHaveLength(1);
    expect(weekly[0].dedupeKey).toBe("checkin:2026-12-06");
    expect(ev.some((e) => e.category === "weigh")).toBe(false);
    expect(weekly[0].body).not.toMatch(/\d/); // nothing personal on the lock screen
  });
  it("Saturday before the event: the 7-day weigh-in nudge waits (event is near)", () => {
    const lc = lifeCoachState(input({ now: at("2026-12-05T07:00:00Z"), today: "2026-12-05" }));
    const ev = evaluateNudges(snap({ today: "2026-12-05", weekday: 6, minutes: 9 * 60 }), xWith(lc));
    expect(ev.some((e) => e.category === "weigh")).toBe(false);
  });
  it("mid-week with no Life Coach prompt: the normal weigh-in nudge still works", () => {
    const lc = lifeCoachState(input({ now: at("2026-12-09T07:00:00Z"), today: "2026-12-09" }));
    const ev = evaluateNudges(snap({ today: "2026-12-09", weekday: 3, minutes: 9 * 60 }), xWith(lc));
    expect(ev.some((e) => e.dedupeKey.startsWith("weigh:"))).toBe(true);
  });
  it("follow-up day has its own key under the same 'checkin' topic (report_delivery suppresses it)", () => {
    const lc = lifeCoachState(input({ now: at("2026-12-07T08:00:00Z"), today: "2026-12-07" }));
    const ev = evaluateNudges(snap({ today: "2026-12-07", weekday: 1, minutes: 9 * 60 + 30 }), xWith(lc));
    const f = ev.find((e) => e.kind === "weekly")!;
    expect(f.dedupeKey).toBe("checkin:2026-12-06:followup");
    expect(f.dedupeKey.split(":")[0]).toBe("checkin");
  });
  it("opening sequence → daytime reminder with a stable key per slot; nothing in the night", () => {
    const signup = at("2026-12-07T08:00:00Z");
    const lc = lifeCoachState(input({ now: new Date(signup.getTime() + 13 * 3_600_000), today: "2026-12-07", signupAt: signup, signupLocal: "2026-12-07", firstWeightAt: signup, firstWeightLocal: "2026-12-07", firstWaistAt: null, firstWaistLocal: null, lastWaistDate: null }));
    const day = evaluateNudges(snap({ today: "2026-12-07", weekday: 1, minutes: 19 * 60 }), xWith(lc)).find((e) => e.dedupeKey.startsWith("weigh:opening"));
    expect(day?.dedupeKey).toBe("weigh:opening-1");
    expect(day?.body).toContain("היקף מותניים");
    expect(day?.body).not.toContain("משקל והיקף");
    const night = evaluateNudges(snap({ today: "2026-12-07", weekday: 1, minutes: 23 * 60 }), xWith(lc));
    expect(night.some((e) => e.dedupeKey.startsWith("weigh:opening"))).toBe(false);
  });
  it("home: the check-in card replaces the weigh-in task/focus; never blocks anything else", () => {
    const plan = dailyPlan(snap(), xWith(lifeCoachState(input())));
    expect(plan.focus.kind).toBe("checkin");
    expect(plan.focus.cta?.href).toBe("/coach/checkin");
    expect(plan.tasks.some((t) => t.kind === "weigh")).toBe(false);
  });
  it("without Life Coach data the coach behaves as before (fails soft)", () => {
    const plan = dailyPlan(snap(), xWith(null));
    expect(plan.focus.kind).toBe("weigh");
  });
});

describe("feedback after a measurement: data → meaning → recommendation → why", () => {
  it("no trend from a single reading", () => {
    const f = measureFeedback("weight", { value: 80, date: "2026-12-06" }, null, "he")!;
    expect(f.meaning).toContain("שתי מדידות");
  });
  it("two readings: change shown, no strong conclusion, no automatic changes", () => {
    const f = measureFeedback("waist", { value: 90, date: "2026-12-13" }, { value: 92, date: "2026-12-06" }, "he")!;
    expect(f.data).toContain("−2");
    expect(f.recommendation).toContain("לא משתנים");
  });
});
