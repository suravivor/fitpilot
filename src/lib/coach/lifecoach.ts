// Life Coach: opening measurements (first 48 hours) and ONE unified weekly event
// (weight + waist + short check-in + weekly summary).
//
// Pure function of plain inputs, so every rule is unit-tested. The engine gathers
// the inputs in one query (engine.buildExtras); rules.ts turns the state into a
// home card, a task tweak and at most one push per moment.
//
// Rules (product decisions, PRD "Life Coach"):
//  • Opening: ask for weight + waist at signup, ~12h, ~24h, and once more before 48h.
//    Stop as soon as both exist; ask only for what's missing; never block the app.
//    "Later" is respected; after 48h the opening sequence ends for good.
//  • Weekly: one event on the user's day (default Sunday morning) + at most one follow-up
//    the next day. Ask only for what's missing (a weigh-in/waist in the last 2 days counts).
//  • Opening finished on Fri/Sat (generally: 0–2 days before the weekly day) → skip that
//    first weekly event only. The chosen day is unchanged; the following week runs normally.
//  • "Not this week" skips that one event. The 7-day weigh-in nudge stays quiet while the
//    opening sequence runs and around the weekly event, so the user is never asked twice.
import { addDays, daysBetween, weekStart } from "../time";

export const BASELINE_HOURS = 48;
/** A measurement this recent (in days, relative to the event date) counts as this week's. */
export const FRESH_DAYS = 2;

export interface LifeCoachInput {
  now: Date;
  today: string; // local YYYY-MM-DD
  checkinDay: number; // 0..6, 0 = Sunday
  signupAt: Date | null;
  signupLocal: string | null; // local date of signup
  firstWeightAt: Date | null; // UTC creation of the first weight entry
  firstWaistAt: Date | null;
  firstWeightLocal: string | null; // local date of that moment (for the Fri/Sat rule)
  firstWaistLocal: string | null;
  lastWeightDate: string | null; // local measured date of the latest entry
  lastWaistDate: string | null;
  checkinDoneThisCycle: boolean;
  snoozeUntil: Date | null;
  skippedCycle: string | null;
}

export interface BaselineState {
  active: boolean; // inside the 48h window AND something still missing
  needWeight: boolean;
  needWaist: boolean;
  /** 0 at signup, 1 ≈12h, 2 ≈24h, 3 = last call before 48h. null outside the window. */
  slot: 0 | 1 | 2 | 3 | null;
  completedAt: string | null; // local date both were first present (only if within 48h)
}

export interface WeeklyState {
  eventDate: string; // the current cycle's event date (on or before today)
  nextEventDate: string;
  isEventDay: boolean;
  isFollowUpDay: boolean;
  done: boolean;
  skipped: boolean; // "not this week" or the opening-measurement rule
  skipReason: "user" | "opening_measurements" | null;
  /** The event is open now (event day or follow-up day, not done, not skipped). */
  open: boolean;
  /** Event open, or the next one is today/tomorrow — the generic weigh-in nudge waits. */
  near: boolean;
  needWeight: boolean;
  needWaist: boolean;
}

export interface LifeCoachState {
  baseline: BaselineState;
  weekly: WeeklyState;
  snoozed: boolean;
  /** What the home screen should prompt for right now, if anything. */
  prompt: { mode: "baseline" | "weekly"; needWeight: boolean; needWaist: boolean } | null;
}

const H = 3_600_000;

function slotFor(hours: number): 0 | 1 | 2 | 3 | null {
  if (hours < 0 || hours >= BASELINE_HOURS) return null;
  if (hours < 12) return 0;
  if (hours < 24) return 1;
  if (hours < 40) return 2;
  return 3;
}

const fresh = (date: string | null, eventDate: string) => !!date && daysBetween(date, eventDate) <= FRESH_DAYS;

export function lifeCoachState(i: LifeCoachInput): LifeCoachState {
  const day = Number.isInteger(i.checkinDay) && i.checkinDay >= 0 && i.checkinDay <= 6 ? i.checkinDay : 0;

  // ── Opening measurements ──
  const hours = i.signupAt ? (i.now.getTime() - i.signupAt.getTime()) / H : Infinity;
  const slot = slotFor(hours);
  const withinWindow = (d: Date | null) => !!(d && i.signupAt && d.getTime() - i.signupAt.getTime() <= BASELINE_HOURS * H);
  const hasWeight = !!i.firstWeightAt;
  const hasWaist = !!i.firstWaistAt;
  let completedAt: string | null = null;
  if (hasWeight && hasWaist && withinWindow(i.firstWeightAt) && withinWindow(i.firstWaistAt)) {
    completedAt = i.firstWeightAt!.getTime() >= i.firstWaistAt!.getTime() ? i.firstWeightLocal : i.firstWaistLocal;
  }
  const baseline: BaselineState = {
    active: slot != null && (!hasWeight || !hasWaist),
    needWeight: !hasWeight,
    needWaist: !hasWaist,
    slot,
    completedAt,
  };

  // ── Weekly event ──
  const eventDate = weekStart(i.today, day); // most recent event day, today included
  const nextEventDate = addDays(eventDate, 7);
  const isEventDay = i.today === eventDate;
  const isFollowUpDay = i.today === addDays(eventDate, 1);
  // The opening rule: opening finished 0–2 days before this event (e.g. Fri/Sat before Sunday).
  const openingSkip = !!completedAt && completedAt <= eventDate && daysBetween(completedAt, eventDate) <= FRESH_DAYS;
  // A user who joined after this event day is not asked about it (their first event is the next one).
  const joinedAfterEvent = !!i.signupLocal && i.signupLocal > eventDate;
  const userSkip = i.skippedCycle === eventDate;
  const skipped = userSkip || openingSkip;
  const needWeight = !fresh(i.lastWeightDate, eventDate);
  const needWaist = !fresh(i.lastWaistDate, eventDate);
  const open = (isEventDay || isFollowUpDay) && !i.checkinDoneThisCycle && !skipped && !joinedAfterEvent;
  const daysToNext = daysBetween(i.today, nextEventDate);
  const weekly: WeeklyState = {
    eventDate,
    nextEventDate,
    isEventDay,
    isFollowUpDay,
    done: i.checkinDoneThisCycle,
    skipped,
    skipReason: userSkip ? "user" : openingSkip ? "opening_measurements" : null,
    open,
    near: open || daysToNext <= 1,
    needWeight,
    needWaist,
  };

  const snoozed = !!(i.snoozeUntil && i.snoozeUntil.getTime() > i.now.getTime());
  let prompt: LifeCoachState["prompt"] = null;
  if (!snoozed) {
    if (baseline.active) prompt = { mode: "baseline", needWeight: baseline.needWeight, needWaist: baseline.needWaist };
    else if (weekly.open) prompt = { mode: "weekly", needWeight, needWaist };
  }
  return { baseline, weekly, snoozed, prompt };
}
