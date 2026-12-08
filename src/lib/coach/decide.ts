// Decision layer (MVP: nutrition + workouts).
//
// The existing rules (evaluateNudges / activeInterventions) stay as DETECTORS: each event they
// produce is a candidate. This layer weighs every candidate against the whole picture —
// today, the last two weeks, training vs. nutrition, sleep/energy, active personal context,
// what happened to earlier recommendations — and returns ONE of:
//   send · modify · ask · silence        (default: silence)
// as a decision package that keeps its reason and the facts behind it (each fact with its
// source and date), so anyone can check afterwards why the coach spoke — or stayed quiet.
//
// Pure: no DB, no network, no AI. Deterministic and testable. An optional AI review
// (decide-ai.ts) may only pick between the options computed here, and falls back to them.
import type { CoachEvent } from "./rules";
import { isTrainingDay } from "./rules";
import type { Snapshot } from "./snapshot";
import type { MemoryItem } from "../repo/coach";
import { hmToMinutes } from "../time";

export type Verdict = "send" | "modify" | "ask" | "silence";
export type Domain = "nutrition" | "workout";
export type FactSource = "user_log" | "measurement" | "user_report" | "assistant_context" | "plan" | "target" | "computed" | "coach_history";

export interface Fact {
  id: string;
  label: string;
  value: number | string | boolean | null;
  unit?: string;
  date: string; // YYYY-MM-DD (local) the fact refers to
  source: FactSource;
}
export interface ContextRef { id: string; text: string; domains: string[]; approval: "user" | "auto_policy" | "legacy"; until: string | null }

export interface Options {
  send: string | null; // the action if sent as detected
  modify: string | null; // an adapted action (context / fatigue / trend)
  easier: string | null; // a lighter alternative
  question: string | null; // one question when information is missing
}

export interface Decision {
  decisionId: string;
  eventId: string; // the detector's event id (shared with the app, Push and the assistant)
  topic: string;
  domain: Domain;
  verdict: Verdict;
  reasonCode: string;
  reason: string;
  factIds: string[]; // the facts this decision rests on (all present in `facts`)
  facts: Fact[];
  trends: string[];
  contexts: ContextRef[];
  action: string | null;
  easier: string | null;
  question: string | null;
  options: Options;
  validUntil: string; // ISO
  confidence: "high" | "medium" | "low";
  confidenceWhy: string;
  engine: "rules" | "rules+ai";
  merged?: string[]; // other event ids folded into this message
}

/** What happened to earlier recommendations on the same topics (coach_recommendations, last 14 days). */
export interface HistoryRow { topic: string; localDate: string; status: string; outcome: string | null }

export interface DecideInput {
  s: Snapshot;
  candidates: CoachEvent[];
  history: HistoryRow[];
  /** Decisions already sent in the current delivery window (one proactive message per window). */
  windowUsed: boolean;
  /** Event ids already said today (as a lead or folded into another message). */
  coveredToday?: string[];
}

const MVP_PREFIX: Record<string, { topic: string; domain: Domain }> = {
  protein: { topic: "protein", domain: "nutrition" },
  calories: { topic: "calories", domain: "nutrition" },
  nolog: { topic: "meal_log", domain: "nutrition" },
  workout: { topic: "workout", domain: "workout" },
  missed: { topic: "missed_workout", domain: "workout" },
  accountability: { topic: "workout_week", domain: "workout" },
};
export const isMvpCandidate = (e: Pick<CoachEvent, "dedupeKey">) => !!MVP_PREFIX[e.dedupeKey.split(":")[0]];

const L = (s: Snapshot, he: string, en: string) => (s.locale === "en" ? en : he);
const r0 = (n: number) => Math.round(n);

// ── Facts ──────────────────────────────────────────────────────────────

/** Days before today with a meaningful log (≥2 meals), newest first. */
function loggedDaysBefore(s: Snapshot) {
  return s.days14.filter((d) => d.date < s.today && d.meals >= 2).sort((a, b) => b.date.localeCompare(a.date));
}

export function activeContexts(s: Snapshot, domain: Domain): ContextRef[] {
  const want = domain === "nutrition" ? ["nutrition", "water"] : ["fitness", "sleep"];
  const out: ContextRef[] = [];
  for (const m of s.memory) {
    let domains: string[] = [];
    try {
      domains = m.domains ? (JSON.parse(m.domains) as string[]) : [];
    } catch {
      domains = [];
    }
    // Only context with a declared, matching domain counts in a decision (free text is never interpreted).
    if (!domains.some((d) => want.includes(d))) continue;
    out.push({ id: m.id, text: m.content, domains, approval: (m.approval ?? "legacy") as ContextRef["approval"], until: m.expires_at ?? null });
  }
  return out;
}

function nutritionFacts(s: Snapshot): { facts: Fact[]; trendLow: boolean; trendOver: boolean; prior: number } {
  const t = s.target!;
  const facts: Fact[] = [
    { id: "protein_today", label: "Protein today", value: r0(s.todayTotals.protein), unit: "g", date: s.today, source: "user_log" },
    { id: "protein_target", label: "Protein target", value: t.protein_g, unit: "g", date: s.today, source: "target" },
    { id: "calories_today", label: "Calories today", value: r0(s.todayTotals.calories), unit: "kcal", date: s.today, source: "user_log" },
    { id: "calories_target", label: "Calorie target", value: t.calories_kcal, unit: "kcal", date: s.today, source: "target" },
    { id: "meals_today", label: "Meals logged today", value: s.todayMeals, date: s.today, source: "user_log" },
    { id: "logged_days_7", label: "Days logged in the last 7", value: s.loggedDays7, date: s.today, source: "computed" },
  ];
  const prior = loggedDaysBefore(s).slice(0, 3);
  const low = prior.filter((d) => d.protein < t.protein_g * 0.8).length;
  const over = prior.filter((d) => d.calories > t.calories_kcal * 1.05).length;
  prior.forEach((d, i) => {
    facts.push({ id: `protein_d${i + 1}`, label: `Protein on ${d.date}`, value: r0(d.protein), unit: "g", date: d.date, source: "user_log" });
    facts.push({ id: `calories_d${i + 1}`, label: `Calories on ${d.date}`, value: r0(d.calories), unit: "kcal", date: d.date, source: "user_log" });
  });
  return { facts, trendLow: prior.length >= 3 && low >= 2, trendOver: prior.length >= 3 && over >= 2, prior: prior.length };
}

function trainingFacts(s: Snapshot): Fact[] {
  const f: Fact[] = [
    { id: "training_day", label: "Planned training day", value: isTrainingDay(s), date: s.today, source: "plan" },
    { id: "trained_today", label: "Workout logged today", value: s.workoutToday, date: s.today, source: "user_log" },
    { id: "workouts_week", label: "Workouts this week", value: s.workoutsThisWeek, date: s.today, source: "user_log" },
    { id: "consecutive_days", label: "Consecutive training days", value: s.consecutiveTrainingDays, date: s.today, source: "computed" },
  ];
  if (s.trainingDaysPerWeek) f.push({ id: "planned_week", label: "Planned workouts per week", value: s.trainingDaysPerWeek, date: s.today, source: "plan" });
  if (s.lastWorkoutDate) f.push({ id: "last_workout", label: "Last workout", value: s.lastWorkoutDate, date: s.lastWorkoutDate, source: "user_log" });
  if (s.habitsToday?.sleep_hours != null) f.push({ id: "sleep_last_night", label: "Sleep last night", value: s.habitsToday.sleep_hours, unit: "h", date: s.today, source: "user_report" });
  if (s.habitsToday?.energy != null) f.push({ id: "energy_today", label: "Energy today (1–5)", value: s.habitsToday.energy, date: s.today, source: "user_report" });
  return f;
}

/** Last two recommendations on this topic both measured as not followed → the advice doesn't fit the routine. */
function notFitting(history: HistoryRow[], topic: string) {
  const rows = history.filter((h) => h.topic === topic && h.outcome).sort((a, b) => b.localDate.localeCompare(a.localDate)).slice(0, 2);
  return rows.length === 2 && rows.every((r) => r.outcome === "not_followed");
}
function handledToday(history: HistoryRow[], topic: string, today: string) {
  return history.some((h) => h.topic === topic && h.localDate === today && (h.outcome === "followed" || h.status === "done"));
}

function hoursLeft(s: Snapshot) {
  const end = Math.max(hmToMinutes(s.settings.evening_time, 21 * 60), 20 * 60) + 90; // last sensible eating time
  return Math.max(0, (end - s.minutes) / 60);
}

// ── Per-candidate decisions ───────────────────────────────────────────────

type Draft = Omit<Decision, "decisionId" | "eventId" | "topic" | "domain" | "validUntil" | "engine" | "options" | "action" | "easier" | "question"> & {
  pick: "send" | "modify" | "easier" | "question" | null;
};

function decideProtein(s: Snapshot, e: CoachEvent, h: HistoryRow[], o: Options, ctx: ContextRef[]): Draft {
  const t = s.target;
  const base = { trends: [] as string[], contexts: ctx, facts: [] as Fact[] };
  if (!t) return { ...base, verdict: "silence", pick: null, reasonCode: "no_target", reason: "No nutrition target — nothing to measure against.", factIds: [], confidence: "high", confidenceWhy: "missing target" };
  const n = nutritionFacts(s);
  const tr = trainingFacts(s);
  const facts = [...n.facts, ...tr, { id: "hours_left", label: "Hours left for eating today", value: Math.round(hoursLeft(s) * 10) / 10, unit: "h", date: s.today, source: "computed" as const }];
  const trends = n.trendLow ? [L(s, "החלבון נמוך מ-80% מהיעד ברוב שלושת הימים הרשומים האחרונים", "Protein below 80% of target on most of the last 3 logged days")] : [];
  const training = isTrainingDay(s) || s.workoutToday;
  const common = { facts, trends, contexts: ctx };
  if (handledToday(h, "protein", s.today)) return { ...common, verdict: "silence", pick: null, reasonCode: "already_handled", reason: "Today's protein recommendation was already followed.", factIds: ["protein_today"], confidence: "high", confidenceWhy: "measured from the log" };
  if (s.todayMeals < 2) return { ...common, verdict: "silence", pick: null, reasonCode: "incomplete_day", reason: "Fewer than two meals logged today — the total is not reliable enough to act on.", factIds: ["meals_today"], confidence: "medium", confidenceWhy: "partial log" };
  if (s.loggedDays7 < 3) return { ...common, verdict: "silence", pick: null, reasonCode: "sparse_logging", reason: "Logged on fewer than 3 of the last 7 days — no reliable trend.", factIds: ["logged_days_7"], confidence: "medium", confidenceWhy: "sparse history" };
  if (!n.trendLow && !training) return { ...common, verdict: "silence", pick: null, reasonCode: "single_day", reason: "One low day without a trend and not a training day — not worth interrupting.", factIds: ["protein_today", "protein_target", "training_day", ...(n.prior ? ["protein_d1"] : [])], confidence: "high", confidenceWhy: "previous days were on target" };
  const why = [
    n.trendLow ? "low protein on most of the last 3 logged days" : null,
    training ? (s.workoutToday ? "trained today" : "a planned training day") : null,
  ].filter(Boolean).join(" + ");
  const ids = ["protein_today", "protein_target", ...(n.trendLow ? ["protein_d1", "protein_d2", "protein_d3"].filter((id) => facts.some((f) => f.id === id)) : []), training ? (s.workoutToday ? "trained_today" : "training_day") : null].filter(Boolean) as string[];
  if (ctx.length) return { ...common, verdict: "modify", pick: "modify", reasonCode: "context_adjusted", reason: `${why}; adjusted to the active personal context.`, factIds: ids, confidence: "medium", confidenceWhy: "depends on assistant-reported context" };
  const late = hoursLeft(s) < 3 || (e.data.caloriesLeft as number) < 250;
  if (late) return { ...common, verdict: "modify", pick: "modify", reasonCode: "plan_tomorrow", reason: `${why}; too little of the day left for a full meal — plan tomorrow instead.`, factIds: [...ids, "hours_left"], confidence: "high", confidenceWhy: "computed from the log and the clock" };
  if (notFitting(h, "protein")) return { ...common, verdict: "modify", pick: "easier", reasonCode: "lighter_after_misses", reason: `${why}; the last two protein suggestions were not followed — offering a smaller step.`, factIds: ids, confidence: "medium", confidenceWhy: "based on two measured outcomes" };
  return { ...common, verdict: "send", pick: "send", reasonCode: n.trendLow ? "trend" : "training_day", reason: `${why}.`, factIds: ids, confidence: n.trendLow && training ? "high" : "medium", confidenceWhy: n.trendLow ? "trend over several logged days" : "single day on a training day" };
}

function decideCalories(s: Snapshot, _e: CoachEvent, h: HistoryRow[], _o: Options, ctx: ContextRef[]): Draft {
  if (!s.target) return { trends: [], contexts: ctx, facts: [], verdict: "silence", pick: null, reasonCode: "no_target", reason: "No target.", factIds: [], confidence: "high", confidenceWhy: "missing target" };
  const n = nutritionFacts(s);
  const left = r0(s.target.calories_kcal - s.todayTotals.calories);
  const common = { facts: n.facts, trends: n.trendOver ? ["Calories above target on most of the last 3 logged days"] : [], contexts: ctx };
  const ids = ["calories_today", "calories_target"];
  if (handledToday(h, "calories", s.today)) return { ...common, verdict: "silence", pick: null, reasonCode: "already_handled", reason: "Already handled today.", factIds: ids, confidence: "high", confidenceWhy: "recorded outcome" };
  if (left < 0 && !n.trendOver) return { ...common, verdict: "silence", pick: null, reasonCode: "single_day_over", reason: "Over target on one day without a trend — one day does not change the trend.", factIds: [...ids, ...(n.prior ? ["calories_d1"] : [])], confidence: "high", confidenceWhy: "previous days within target" };
  if (ctx.length) return { ...common, verdict: "modify", pick: "modify", reasonCode: "context_adjusted", reason: "Close to the calorie frame; adjusted to the active personal context.", factIds: ids, confidence: "medium", confidenceWhy: "depends on assistant-reported context" };
  if (left < 0) return { ...common, verdict: "modify", pick: "modify", reasonCode: "trend_over", reason: "Above the calorie target on most recent days — plan, don't compensate.", factIds: [...ids, "calories_d1", "calories_d2", "calories_d3"].filter((id) => n.facts.some((f) => f.id === id)), confidence: "high", confidenceWhy: "trend over several days" };
  return { ...common, verdict: "send", pick: "send", reasonCode: "frame_closing", reason: "Little left in today's calorie frame with eating time left.", factIds: ids, confidence: "high", confidenceWhy: "computed from the log" };
}

function decideNoLog(s: Snapshot, _e: CoachEvent, _h: HistoryRow[], _o: Options, ctx: ContextRef[]): Draft {
  const facts = [
    { id: "meals_today", label: "Meals logged today", value: s.todayMeals, date: s.today, source: "user_log" as const },
    { id: "logged_days_7", label: "Days logged in the last 7", value: s.loggedDays7, date: s.today, source: "computed" as const },
  ];
  const common = { facts, trends: [], contexts: ctx };
  if (ctx.length) return { ...common, verdict: "silence", pick: null, reasonCode: "context_explains", reason: "An active personal context explains a different routine today.", factIds: ["meals_today"], confidence: "medium", confidenceWhy: "assistant-reported context" };
  return { ...common, verdict: "send", pick: "send", reasonCode: "habit_break", reason: "No meals logged today by someone who usually logs.", factIds: ["meals_today", "logged_days_7"], confidence: "high", confidenceWhy: "logging habit is established" };
}

function decideWorkoutToday(s: Snapshot, _e: CoachEvent, h: HistoryRow[], _o: Options, ctx: ContextRef[]): Draft {
  const facts = trainingFacts(s);
  const common = { facts, trends: [] as string[], contexts: ctx };
  const sleep = s.habitsToday?.sleep_hours;
  const energy = s.habitsToday?.energy;
  const tired = (sleep != null && sleep < 6) || (energy != null && energy <= 2);
  if (handledToday(h, "workout", s.today) || s.workoutToday) return { ...common, verdict: "silence", pick: null, reasonCode: "already_done", reason: "The workout is already logged.", factIds: ["trained_today"], confidence: "high", confidenceWhy: "logged" };
  if (s.trainingDaysPerWeek && s.workoutsThisWeek >= s.trainingDaysPerWeek) return { ...common, verdict: "silence", pick: null, reasonCode: "week_complete", reason: "This week's planned workouts are done.", factIds: ["workouts_week", "planned_week"], confidence: "high", confidenceWhy: "logged" };
  if (ctx.length) return { ...common, verdict: "modify", pick: "modify", reasonCode: "context_adjusted", reason: "A planned training day; adjusted to the active personal context.", factIds: ["training_day"], confidence: "medium", confidenceWhy: "assistant-reported context" };
  if (tired) return { ...common, verdict: "modify", pick: "modify", reasonCode: "fatigue", reason: "A planned training day after short sleep / low energy — a lighter session.", factIds: ["training_day", ...(sleep != null ? ["sleep_last_night"] : []), ...(energy != null ? ["energy_today"] : [])], confidence: "high", confidenceWhy: "user-reported sleep/energy" };
  if (s.consecutiveTrainingDays >= 4) return { ...common, verdict: "modify", pick: "modify", reasonCode: "load", reason: "Four or more training days in a row — recovery first.", factIds: ["consecutive_days"], confidence: "high", confidenceWhy: "logged" };
  return { ...common, verdict: "send", pick: "send", reasonCode: "planned", reason: "A planned training day and no workout yet.", factIds: ["training_day", "trained_today"], confidence: "high", confidenceWhy: "plan + log" };
}

function decideMissed(s: Snapshot, e: CoachEvent, h: HistoryRow[], _o: Options, ctx: ContextRef[], topic: string): Draft {
  const facts = trainingFacts(s);
  const common = { facts, trends: [] as string[], contexts: ctx };
  const sleep = s.habitsToday?.sleep_hours;
  const energy = s.habitsToday?.energy;
  if (ctx.length) return { ...common, verdict: "silence", pick: null, reasonCode: "context_explains", reason: "The gap is explained by an active personal context (e.g. travel or load) — no reminder.", factIds: ["last_workout"].filter((id) => facts.some((f) => f.id === id)), confidence: "medium", confidenceWhy: "assistant-reported context" };
  if (s.workoutToday) return { ...common, verdict: "silence", pick: null, reasonCode: "already_done", reason: "Trained today.", factIds: ["trained_today"], confidence: "high", confidenceWhy: "logged" };
  const ids = [s.lastWorkoutDate ? "last_workout" : null, s.trainingDaysPerWeek ? "planned_week" : null, "workouts_week"].filter(Boolean) as string[];
  if ((sleep != null && sleep < 6) || (energy != null && energy <= 2) || notFitting(h, topic))
    return { ...common, verdict: "modify", pick: "easier", reasonCode: "lighter_return", reason: "Gap in training with low sleep/energy or two unanswered reminders — offer the smallest step back.", factIds: [...ids, ...(sleep != null ? ["sleep_last_night"] : []), ...(energy != null ? ["energy_today"] : [])], confidence: "medium", confidenceWhy: "mixed signals" };
  // No explanation in the data → the reason is unknown: ask, don't assume lack of persistence.
  return { ...common, verdict: "ask", pick: "question", reasonCode: "unexplained_gap", reason: "Training gap beyond the plan's rhythm with no known reason.", factIds: ids, confidence: "medium", confidenceWhy: "cause unknown" };
}

function optionsFor(s: Snapshot, e: CoachEvent): Options {
  const k = e.dedupeKey.split(":")[0];
  const t = s.target;
  switch (k) {
    case "protein": {
      const left = t ? r0(t.protein_g - s.todayTotals.protein) : 0;
      return {
        send: L(s, `ארוחה עשירה בחלבון עכשיו (חסרים ${left} גרם).`, `A protein-rich meal now (${left} g to go).`),
        modify: L(s, "מחר להתחיל עם ארוחת בוקר עשירה בחלבון, במקום להעמיס הערב.", "Tomorrow, start with a protein-rich breakfast instead of loading up tonight."),
        easier: L(s, "חטיף חלבון אחד קטן — יוגורט חלבון או קוטג'.", "One small protein snack — protein yogurt or cottage cheese."),
        question: null,
      };
    }
    case "calories":
      return {
        send: L(s, "להמשך היום: משהו קל שמבוסס על חלבון וירקות.", "For the rest of today: something light, protein and vegetables."),
        modify: L(s, "לא לקצץ כפיצוי. מחר לבנות את היום סביב ארוחות קבועות.", "No compensating. Tomorrow, build the day around regular meals."),
        easier: L(s, "רק לשים לב לארוחה אחת מחר.", "Just watch one meal tomorrow."),
        question: null,
      };
    case "nolog":
      return { send: L(s, "צילום מהיר של הארוחה הבאה.", "A quick photo of your next meal."), modify: null, easier: null, question: null };
    case "workout":
      return {
        send: L(s, "האימון המתוכנן להיום.", "Today's planned workout."),
        modify: L(s, "אימון קל יותר היום: פחות סטים, אותם תרגילים עיקריים, או מנוחה פעילה.", "A lighter session today: fewer sets of the main lifts, or active rest."),
        easier: L(s, "20 דקות של התרגילים העיקריים.", "20 minutes of the main lifts."),
        question: null,
      };
    default:
      return {
        send: L(s, "לחזור לאימון הבא בתוכנית.", "Back to the next planned workout."),
        modify: L(s, "לחזור בהדרגה: אימון קצר וקל.", "Ease back in: a short, light session."),
        easier: L(s, "20 דקות של התרגילים העיקריים מספיקות כדי לשמור על הרצף.", "20 minutes of the main lifts is enough to keep the streak."),
        question: L(s, "מה עצר את האימונים השבוע — זמן, עייפות או משהו אחר?", "What held training back this week — time, energy or something else?"),
      };
  }
}

function endOfDayIso(s: Snapshot) {
  return new Date(s.now.getTime() + (24 * 60 - s.minutes) * 60_000).toISOString();
}

/** Decide one detector candidate. */
export function decideOne(s: Snapshot, e: CoachEvent, history: HistoryRow[]): Decision {
  const meta = MVP_PREFIX[e.dedupeKey.split(":")[0]];
  const ctx = activeContexts(s, meta.domain);
  const o = optionsFor(s, e);
  const k = e.dedupeKey.split(":")[0];
  const d =
    k === "protein" ? decideProtein(s, e, history, o, ctx)
    : k === "calories" ? decideCalories(s, e, history, o, ctx)
    : k === "nolog" ? decideNoLog(s, e, history, o, ctx)
    : k === "workout" ? decideWorkoutToday(s, e, history, o, ctx)
    : decideMissed(s, e, history, o, ctx, meta.topic);
  const ctxFacts: Fact[] = d.contexts.map((c) => ({ id: `ctx_${c.id}`, label: c.text, value: c.domains.join(","), date: s.today, source: "assistant_context" as const }));
  const facts = [...d.facts, ...ctxFacts];
  const factIds = [...d.factIds, ...ctxFacts.map((f) => f.id)].filter((id, i, a) => a.indexOf(id) === i && facts.some((f) => f.id === id));
  const action = d.pick === "send" ? o.send : d.pick === "modify" ? o.modify ?? o.easier : d.pick === "easier" ? o.easier : null;
  return {
    decisionId: `dec:${e.dedupeKey}`,
    eventId: e.dedupeKey,
    topic: meta.topic,
    domain: meta.domain,
    verdict: d.verdict,
    reasonCode: d.reasonCode,
    reason: d.reason,
    factIds,
    facts,
    trends: d.trends,
    contexts: d.contexts,
    action,
    easier: d.verdict === "silence" ? null : o.easier && o.easier !== action ? o.easier : null,
    question: d.verdict === "ask" ? o.question : null,
    options: o,
    validUntil: endOfDayIso(s),
    confidence: d.confidence,
    confidenceWhy: d.confidenceWhy,
    engine: "rules",
  };
}

/**
 * Decide all MVP candidates of one run. At most ONE proactive message per delivery window:
 * the strongest non-silent decision wins; a second one from the other domain is folded into it
 * (one message, two topics); everything else is silenced with a reason.
 */
export function decideAll(input: DecideInput): Decision[] {
  const { s, history } = input;
  const decided = input.candidates.filter(isMvpCandidate).map((e) => ({ e, d: decideOne(s, e, history) }));
  for (const x of decided)
    if (x.d.verdict !== "silence" && input.coveredToday?.includes(x.d.eventId))
      Object.assign(x.d, { verdict: "silence", reasonCode: "already_sent", reason: "Already said today.", action: null, easier: null, question: null });
  const speaking = decided.filter((x) => x.d.verdict !== "silence").sort((a, b) => b.e.priority - a.e.priority);
  if (input.windowUsed) {
    for (const x of speaking) Object.assign(x.d, { verdict: "silence", reasonCode: "window_used", reason: "A coach message was already sent in this delivery window.", action: null, easier: null, question: null });
    return decided.map((x) => x.d);
  }
  const [lead, ...rest] = speaking;
  if (lead) {
    const partner = rest.find((x) => x.d.domain !== lead.d.domain);
    for (const x of rest) {
      if (x === partner) {
        lead.d.merged = [x.d.eventId];
        Object.assign(x.d, { verdict: "silence", reasonCode: "merged", reason: `Folded into ${lead.d.eventId}.` });
      } else Object.assign(x.d, { verdict: "silence", reasonCode: "one_per_window", reason: "Only one proactive message per delivery window.", action: null, easier: null, question: null });
    }
  }
  return decided.map((x) => x.d);
}

/** In-app text for a decision (the assistant phrases its own from the same package). */
export function decisionMessage(s: Snapshot, lead: Decision, base: CoachEvent, partner?: { d: Decision; e: CoachEvent }): { title: string; body: string } {
  const lines: string[] = [];
  const title = lead.verdict === "ask" ? L(s, "שאלה קצרה", "A quick question") : base.title;
  if (lead.verdict === "send") lines.push(base.body);
  else if (lead.action) lines.push(lead.action);
  if (lead.question) lines.push(lead.question);
  if (lead.easier && lead.verdict !== "send") lines.push(L(s, `ואם קשה: ${lead.easier}`, `If that's too much: ${lead.easier}`));
  if (partner?.d.action) lines.push(L(s, `וגם: ${partner.d.action}`, `Also: ${partner.d.action}`));
  return { title, body: lines.join(" ") };
}

const REASON_HE: Record<string, string> = {
  trend: "החלבון נמוך ברוב הימים האחרונים, לא רק היום",
  training_day: "יום אימון, והחלבון עוד רחוק מהיעד",
  context_adjusted: "ההמלצה הותאמה להקשר האישי שלך",
  plan_tomorrow: "נשאר מעט מהיום, אז עדיף לתכנן את מחר",
  lighter_after_misses: "ההצעות הקודמות לא התאימו לשגרה, אז הצעד קטן יותר",
  trend_over: "הקלוריות מעל היעד בכמה ימים אחרונים",
  frame_closing: "נשאר מעט מהמסגרת הקלורית של היום",
  habit_break: "עוד לא נרשמו ארוחות היום, ובדרך כלל אתה רושם",
  fatigue: "יום אימון אחרי שינה קצרה או אנרגיה נמוכה",
  load: "ארבעה ימי אימון ברצף או יותר — קודם התאוששות",
  planned: "יום אימון מתוכנן ועוד לא נרשם אימון",
  lighter_return: "הפסקה באימונים, עם עייפות או תזכורות שלא נענו",
  unexplained_gap: "עברו יותר ימים מהקצב של התוכנית, ואין לי הסבר",
  ai_send: "אחרי שקילה של כל הנתונים, כדאי לפעול היום",
  ai_modify: "אחרי שקילה של כל הנתונים, ההמלצה הותאמה",
  ai_ask: "חסר לי מידע כדי להמליץ",
};
const FACT_HE: Record<string, string> = {
  protein_today: "חלבון היום", protein_target: "יעד חלבון", calories_today: "קלוריות היום", calories_target: "יעד קלוריות",
  meals_today: "ארוחות שנרשמו היום", logged_days_7: "ימי רישום ב-7 האחרונים", training_day: "יום אימון מתוכנן", trained_today: "אימון היום",
  workouts_week: "אימונים השבוע", planned_week: "אימונים מתוכננים בשבוע", consecutive_days: "ימי אימון ברצף", last_workout: "אימון אחרון",
  sleep_last_night: "שינה בלילה", energy_today: "אנרגיה היום (1–5)", hours_left: "שעות שנותרו לאכילה",
  protein_d1: "חלבון ביום הרישום האחרון", protein_d2: "חלבון יום רישום קודם", protein_d3: "חלבון יום רישום שלישי",
  calories_d1: "קלוריות ברישום האחרון", calories_d2: "קלוריות ביום רישום קודם", calories_d3: "קלוריות ביום רישום שלישי",
};
const UNIT_HE: Record<string, string> = { g: "גרם", kcal: "קלוריות", h: "שעות" };

/** A short human explanation for the app ("why am I seeing this"). Never prompts or internals. */
export function whyText(s: Snapshot, d: Decision): string {
  const he = s.locale !== "en";
  const used = d.facts.filter((f) => d.factIds.includes(f.id) && f.source !== "assistant_context").slice(0, 4);
  const val = (f: Fact) => (typeof f.value === "boolean" ? (f.value ? (he ? "כן" : "yes") : he ? "לא" : "no") : String(f.value)) + (f.unit ? ` ${he ? UNIT_HE[f.unit] ?? f.unit : f.unit}` : "");
  const facts = used.map((f) => `${he ? FACT_HE[f.id] ?? f.label : f.label}: ${val(f)}`).join(" · ");
  const reason = he ? REASON_HE[d.reasonCode] ?? d.reason : d.reason;
  const ctx = d.contexts.length
    ? he
      ? ` הקשר שנלקח בחשבון: ${d.contexts.map((c) => c.text).join("; ")}${d.contexts.some((c) => c.approval === "auto_policy") ? " (מהעוזרת, לא אושר ידנית)" : ""}.`
      : ` Context considered: ${d.contexts.map((c) => c.text).join("; ")}.`
    : "";
  return `${reason}.${facts ? ` ${facts}.` : ""}${ctx}`;
}

export type { MemoryItem };
