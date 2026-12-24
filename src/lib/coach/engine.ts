// Runs the coach for one user at one moment: build the snapshot, decide
// what's due, write it to the coach inbox (deduped), and — when allowed —
// send a push notification.
//
// Delivery policy (all in the user's timezone):
//  - proactive coaching off → nothing is generated
//  - quiet hours (default 22:00–07:00) → in-app only, no push
//  - category toggles (nutrition / workout / check-in reminders)
//  - at most N pushes per day (default 3), at least 2h apart, 1 per run
//  - every message/notification has a dedupe key → never sent twice
import { activeHold } from "./safety";
import { deliveredByAssistant, deliveredTopicsSince } from "./coordination";
import { getEnv, getVar } from "../cf";
import { decideAll, decisionMessage, isMvpCandidate, whyText, type Decision } from "./decide";
import { aiDecisionsEnabled, reviewDecision, type TextRunner } from "./decide-ai";
import { loadDecisionContext } from "./decision-store";
import { claimEvent, markDelivered, releaseClaim } from "./claims";
import { runText } from "../ai/run";
import { getFoodsByIds } from "../repo/foods";
import {
  addMessage,
  listPushSubs,
  markPushResult,
  reserveNotification,
  sentPushCountSince,
  setNotificationStatus,
} from "../repo/coach";
import { buildSnapshot, type Snapshot } from "./snapshot";
import { adaptiveLimits, assistantIsPrimary } from "./active";
import { evaluateNudges, type CoachEvent, type Extras } from "./rules";
import { COMBO_FOOD_IDS, nextMealTarget, suggestMeals } from "./suggest";
import { defaultSlotFor } from "../repo/meals";
import { daysBetween, hmToMinutes, inWindow, localDate, sqlTime, weekStart } from "../time";
import { lifeCoachState, type LifeCoachState } from "./lifecoach";
import { sendPush, type VapidKeys } from "../push/webpush";
import { evaluateOpen, learningState, markChannel, recommendationFor, recordRecommendation } from "./learning";
import { topicOf } from "./coordination";

export async function buildExtras(db: D1Database, s: Snapshot): Promise<Extras> {
  const [foods, pending, checkin] = await Promise.all([
    getFoodsByIds(db, s.userId, COMBO_FOOD_IDS),
    db
      .prepare(`SELECT 1 AS x FROM ai_insights WHERE user_id = ? AND requires_approval = 1 AND approval_state = 'PENDING' LIMIT 1`)
      .bind(s.userId)
      .first(),
    db
      .prepare(`SELECT 1 AS x FROM check_ins WHERE user_id = ? AND week_start_date = ? LIMIT 1`)
      .bind(s.userId, weekStart(s.today))
      .first(),
  ]);
  const t = s.target;
  const remaining = t
    ? { calories: t.calories_kcal - s.todayTotals.calories, protein: t.protein_g - s.todayTotals.protein }
    : { calories: 700, protein: 35 };
  const suggestions =
    remaining.calories > 120
      ? suggestMeals(foods, remaining, defaultSlotFor(s.minutes), s.profile.dietary_prefs, s.profile.allergies, s.locale, 2, nextMealTarget(remaining.calories, s.minutes))
      : [];
  return {
    suggestions,
    // Shown with the suggestions so a single-meal idea never reads as a whole-day menu.
    suggestionContext: remaining.calories > 120 ? { mealCalories: nextMealTarget(remaining.calories, s.minutes), remainingCalories: Math.round(remaining.calories), remainingProtein: Math.max(0, Math.round(remaining.protein)) } : null,
    pendingApproval: !!pending,
    checkinDoneThisWeek: !!checkin,
    lifeCoach: await loadLifeCoach(db, s),
  };
}

const utc = (v: string | null | undefined) => (v ? new Date(v.includes("T") ? v : `${v.replace(" ", "T")}Z`) : null);

/**
 * Inputs for the Life Coach rules in ONE query (signup time, first/last weight and waist,
 * check-in in the current cycle). Fails soft: on any error the coach simply has no
 * Life Coach prompt, and everything else keeps working.
 */
export async function loadLifeCoach(db: D1Database, s: Snapshot): Promise<LifeCoachState | null> {
  try {
    const st = s.settings as { checkin_day?: number | null; measure_snooze_until?: string | null; checkin_skipped_cycle?: string | null };
    const checkinDay = st.checkin_day ?? 0;
    const eventDate = weekStart(s.today, checkinDay);
    const dayStartUtc = new Date(s.now.getTime() - s.minutes * 60_000);
    const cycleStartUtc = new Date(dayStartUtc.getTime() - daysBetween(eventDate, s.today) * 86_400_000);
    const r = await db
      .prepare(
        `SELECT u.created_at AS signup_at,
                (SELECT MIN(created_at) FROM weight_entries WHERE user_id = u.id) AS first_weight_at,
                (SELECT MAX(substr(measured_at, 1, 10)) FROM weight_entries WHERE user_id = u.id) AS last_weight_date,
                (SELECT MIN(created_at) FROM body_measurements WHERE user_id = u.id AND measurement_type = 'waist') AS first_waist_at,
                (SELECT MAX(substr(measured_at, 1, 10)) FROM body_measurements WHERE user_id = u.id AND measurement_type = 'waist') AS last_waist_date,
                (SELECT COUNT(*) FROM check_ins WHERE user_id = u.id AND created_at >= ?) AS checkins
           FROM users u WHERE u.id = ?`
      )
      .bind(sqlTime(cycleStartUtc), s.userId)
      .first<{ signup_at: string | null; first_weight_at: string | null; last_weight_date: string | null; first_waist_at: string | null; last_waist_date: string | null; checkins: number }>();
    if (!r) return null;
    const signupAt = utc(r.signup_at);
    const firstWeightAt = utc(r.first_weight_at);
    const firstWaistAt = utc(r.first_waist_at);
    return lifeCoachState({
      now: s.now,
      today: s.today,
      checkinDay,
      signupAt,
      signupLocal: signupAt ? localDate(signupAt, s.tz) : null,
      firstWeightAt,
      firstWaistAt,
      firstWeightLocal: firstWeightAt ? localDate(firstWeightAt, s.tz) : null,
      firstWaistLocal: firstWaistAt ? localDate(firstWaistAt, s.tz) : null,
      lastWeightDate: r.last_weight_date,
      lastWaistDate: r.last_waist_date,
      checkinDoneThisCycle: Number(r.checkins) > 0,
      snoozeUntil: utc(st.measure_snooze_until ?? null),
      skippedCycle: st.checkin_skipped_cycle ?? null,
    });
  } catch {
    return null;
  }
}

/** True when the assistant already delivered the check-in during this weekly cycle (not just today). */
export async function checkinDeliveredThisCycle(db: D1Database, s: Snapshot, lc: LifeCoachState): Promise<boolean> {
  const dayStartUtc = new Date(s.now.getTime() - s.minutes * 60_000);
  const since = new Date(dayStartUtc.getTime() - daysBetween(lc.weekly.eventDate, s.today) * 86_400_000);
  return (await deliveredTopicsSince(db, s.userId, since)).includes("checkin");
}

export function vapidKeys(): VapidKeys | null {
  const publicKey = getVar("VAPID_PUBLIC_KEY");
  const privateKey = getVar("VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: getVar("VAPID_SUBJECT") ?? "mailto:fitpilot@example.com" };
}

/**
 * Lock-screen privacy (decision A, 2026-12-06): a push never carries personal details
 * (no calories, protein, water, weight, workout names or counts). The full message is in
 * the coach inbox inside FitPilot; the notification only says there is something to see.
 */
export function pushPayload(e: CoachEvent, locale: "he" | "en"): { title: string; body: string } {
  const he = locale === "he";
  const title = he ? "המאמן שלך" : "Your coach";
  const body =
    e.kind === "morning"
      ? he ? "התוכנית להיום מוכנה." : "Today's plan is ready."
      : e.kind === "evening"
        ? he ? "סיכום היום מוכן." : "Today's summary is ready."
        : e.kind === "weekly"
          ? he ? "הבדיקה השבועית מחכה לך." : "Your weekly check-in is waiting."
          : e.category === "weigh"
            ? he ? "יש לך תזכורת מדידה." : "You have a measurement reminder."
            : he ? "יש לך הודעה חדשה מהמאמן." : "You have a new message from your coach.";
  return { title, body: he ? `${body} הפרטים בתוך FitPilot.` : `${body} Details in FitPilot.` };
}

function categoryAllowed(s: Snapshot, e: CoachEvent): boolean {
  const st = s.settings;
  if (e.category === "nutrition") return st.nutrition_reminders === 1;
  if (e.category === "workout") return st.workout_reminders === 1;
  if (e.category === "checkin") return st.checkin_reminders === 1;
  if (e.category === "water") return (st as { water_reminders?: number }).water_reminders !== 0;
  if (e.category === "weigh") return (st as { weigh_reminders?: number }).weigh_reminders !== 0;
  return true;
}

export interface RunReport {
  userId: string;
  generated: string[];
  pushed: string[];
  skipped: Array<{ key: string; reason: string }>;
  decisions?: Array<{ eventId: string; verdict: string; reasonCode: string; engine: string }>;
}

const FUTURE_REASONS = ["plan_tomorrow", "trend_over"];

/** Event prefixes that describe the SAME situation, whichever mechanism (old rules / decision layer) detects it. */
export const SITUATIONS: Record<string, string[]> = { logging: ["quiet", "nolog"] };

/** Drops an event when another event of the same situation was already sent today, or is stronger in this run. */
export async function oneSituationPerDay(db: D1Database, s: Snapshot, events: CoachEvent[], dayStartUtc: Date, report: RunReport): Promise<CoachEvent[]> {
  const prefixOf = (k: string) => k.split(":")[0];
  const groupOf = (k: string) => Object.entries(SITUATIONS).find(([, ps]) => ps.includes(prefixOf(k)))?.[0] ?? null;
  if (!events.some((e) => groupOf(e.dedupeKey))) return events;
  let sentToday: string[] = [];
  try {
    const { results } = await db.prepare(`SELECT dedupe_key FROM coach_messages WHERE user_id = ? AND role = 'coach' AND dedupe_key IS NOT NULL AND created_at >= ?`).bind(s.userId, sqlTime(dayStartUtc)).all<{ dedupe_key: string }>();
    sentToday = (results ?? []).map((r) => r.dedupe_key);
  } catch {}
  const taken = new Set(sentToday.map(groupOf).filter(Boolean) as string[]);
  const out: CoachEvent[] = [];
  for (const e of [...events].sort((a, b) => b.priority - a.priority)) {
    const g = groupOf(e.dedupeKey);
    if (g && taken.has(g) && !sentToday.includes(e.dedupeKey)) {
      report.skipped.push({ key: e.dedupeKey, reason: `same_situation:${g}` });
      continue;
    }
    if (g) taken.add(g);
    out.push(e);
  }
  return out.sort((a, b) => b.priority - a.priority);
}

/**
 * Runs the MVP detectors' events through the decision layer. Non-MVP events (morning brief, evening
 * summary, check-in, water, weigh-in, progress…) pass through exactly as before.
 * Optional AI review only with COACH_AI_DECISIONS=on and the existing AI binding; otherwise rules only.
 */
export async function applyDecisions(db: D1Database, s: Snapshot, detected: CoachEvent[], runner?: TextRunner | null) {
  const mvp = detected.filter(isMvpCandidate);
  const others = detected.filter((e) => !isMvpCandidate(e));
  if (!mvp.length) return { events: detected, decisions: [] as Decision[], partners: [] as CoachEvent[] };
  const dc = await loadDecisionContext(db, s);
  let decisions = decideAll({ s, candidates: mvp, history: dc.history, windowUsed: dc.windowUsed, coveredToday: dc.coveredToday });
  const run = runner === undefined ? defaultRunner() : runner;
  if (run) decisions = await Promise.all(decisions.map(async (d) => (await reviewDecision(d, run)).decision));
  const byKey = new Map(mvp.map((e) => [e.dedupeKey, e]));
  const partners: CoachEvent[] = [];
  const spoken: CoachEvent[] = [];
  for (const d of decisions) {
    if (d.verdict === "silence") continue;
    const base = byKey.get(d.eventId)!;
    const partnerDec = d.merged?.length ? decisions.find((x) => x.eventId === d.merged![0]) : undefined;
    const partnerEv = partnerDec ? byKey.get(partnerDec.eventId) : undefined;
    if (partnerEv) partners.push(partnerEv);
    const msg = decisionMessage(s, d, base, partnerDec && partnerEv ? { d: { ...partnerDec, action: partnerDec.options.send }, e: partnerEv } : undefined);
    const { options: _o, ...pkg } = d;
    spoken.push({ ...base, title: msg.title, body: msg.body, data: { ...base.data, decision: { ...pkg, why: whyText(s, d) } } });
  }
  return { events: [...others, ...spoken].sort((a, b) => b.priority - a.priority), decisions, partners };
}

function defaultRunner(): TextRunner | null {
  try {
    if (!aiDecisionsEnabled(getVar("COACH_AI_DECISIONS"))) return null;
    const ai = getEnv().AI;
    if (!ai) return null;
    return async (messages) => {
      const r = await runText(ai, messages, { maxTokens: 220, temperature: 0.1 });
      return { text: r.text, model: r.model };
    };
  } catch {
    return null;
  }
}

/** Deliver due events. `push=false` → in-app inbox only (e.g. when the user opens the app). */
export async function deliverDue(db: D1Database, s: Snapshot, x: Extras, opts: { push: boolean }): Promise<RunReport> {
  // Urgent safety hold (check-in level 3): no reminders, training or deficit nudges until the user says they're OK.
  const hold = await activeHold(db, s.userId).catch(() => null);
  if (hold?.level === 3) return { userId: s.userId, generated: [], pushed: [], skipped: [{ key: "all", reason: "safety_hold" }] };
  const report: RunReport = { userId: s.userId, generated: [], pushed: [], skipped: [] };
  if (s.settings.proactive_coaching_enabled !== 1) return report;

  // Learning coach: first close what the user's data already answers, then learn from the last 4 weeks.
  await evaluateOpen(db, s);
  const detected = evaluateNudges(s, x);
  if (!detected.length) return report;
  const learned = await learningState(db, s.userId, s.today);
  // A topic the user paused (learning) is dropped before any decision, exactly as before.
  const active = detected.filter((e) => {
    const tp = topicOf(e.dedupeKey);
    if (tp && (learned.paused as string[]).includes(tp)) {
      report.skipped.push({ key: e.dedupeKey, reason: "learned_paused" });
      return false;
    }
    return true;
  });
  // One situation, one message a day — across the old rules and the decision layer (e.g. "gone quiet" and
  // "nothing logged today" are the same situation; only one of them may speak today).
  const situational = await oneSituationPerDay(db, s, active, new Date(s.now.getTime() - s.minutes * 60_000), report);
  // Decision layer (MVP: nutrition + workouts): detectors propose, one decision weighs the whole picture.
  const { events, decisions, partners } = await applyDecisions(db, s, situational);
  report.decisions = decisions.map((d) => ({ eventId: d.eventId, verdict: d.verdict, reasonCode: d.reasonCode, engine: d.engine }));
  for (const d of decisions) if (d.verdict === "silence") report.skipped.push({ key: d.eventId, reason: `decision:${d.reasonCode}` });

  const quietStart = hmToMinutes(s.settings.quiet_hours_start, 22 * 60);
  const quietEnd = hmToMinutes(s.settings.quiet_hours_end, 7 * 60);
  const quiet = inWindow(s.minutes, quietStart, quietEnd);
  const keys = opts.push ? vapidKeys() : null;
  const dayStartUtc = new Date(s.now.getTime() - s.minutes * 60_000);
  const baseMax = Math.max(0, Math.min(8, s.settings.max_daily_notifications ?? 3));
  // Active Coach: learn from the last week — messages nobody opens mean fewer, more important pushes.
  const eng = opts.push ? await engagement(db, s.userId) : { sent7: 0, read7: 0 };
  const { maxPerDay, minPriority } = adaptiveLimits(baseMax, eng.sent7, eng.read7);
  // While the user's assistant (e.g. Instinct) is active, it is the main channel: FitPilot keeps every message in the
  // in-app coach and hands it to the assistant through get_briefing (coordination.toDeliver) — no second push.
  const assistantChannel = opts.push ? assistantIsPrimary(await assistantLastUsed(db, s.userId), s.now) : false;
  let pushedThisRun = false;
  // Reminders the user's assistant already delivered today (e.g. on WhatsApp) are not repeated.
  const delivered = await deliveredTopicsSince(db, s.userId, dayStartUtc);

  for (const e of events) {
    if (deliveredByAssistant(e.dedupeKey, delivered) || (e.dedupeKey.endsWith(":followup") && x.lifeCoach && (await checkinDeliveredThisCycle(db, s, x.lifeCoach)))) {
      report.skipped.push({ key: e.dedupeKey, reason: "delivered_by_assistant" });
      continue;
    }
    const topic = topicOf(e.dedupeKey);
    if (topic && (learned.paused as string[]).includes(topic)) {
      report.skipped.push({ key: e.dedupeKey, reason: "learned_paused" });
      continue;
    }
    // origin: which mechanism produced it — the decision layer (nutrition + workouts) or the earlier rules.
    const origin = (e.data as { decision?: unknown }).decision ? "decision_engine" : "rules";
    const msg = await addMessage(db, s.userId, { role: "coach", kind: e.kind, body: `${e.title}\n${e.body}`, data: { ...e.data, url: e.url, eventId: e.dedupeKey, origin }, dedupeKey: e.dedupeKey });
    if (!msg) {
      report.skipped.push({ key: e.dedupeKey, reason: "already_delivered" });
      continue;
    }
    report.generated.push(e.dedupeKey);
    const dec = (e.data as { decision?: Decision }).decision;
    // Future-oriented advice ("plan tomorrow") is not measured against today's numbers.
    const rec = dec && FUTURE_REASONS.includes(dec.reasonCode) ? null : recommendationFor(e, s);
    if (rec) await recordRecommendation(db, s.userId, e.dedupeKey, rec, s.today);
    // A topic folded into this message is tracked too (one message, two recommendations).
    for (const pe of dec?.merged ? partners.filter((p) => dec.merged!.includes(p.dedupeKey)) : []) {
      const pr = recommendationFor(pe, s);
      if (pr) await recordRecommendation(db, s.userId, pe.dedupeKey, pr, s.today);
    }

    if (!opts.push) continue;
    const reason = !keys
      ? "push_not_configured"
      : s.settings.notifications_enabled !== 1
      ? "notifications_off"
      : !categoryAllowed(s, e)
      ? "category_off"
      : assistantChannel
      ? "assistant_channel"
      : e.priority < minPriority
      ? "low_engagement"
      : topic && (learned.pushOff as string[]).includes(topic)
      ? "learned_low_follow"
      : quiet
      ? "quiet_hours"
      : pushedThisRun
      ? "one_per_run"
      : null;
    if (reason) {
      report.skipped.push({ key: e.dedupeKey, reason });
      continue;
    }
    const [sentToday, sentRecently] = await Promise.all([
      sentPushCountSince(db, s.userId, sqlTime(dayStartUtc)),
      sentPushCountSince(db, s.userId, sqlTime(new Date(s.now.getTime() - 2 * 3600_000))),
    ]);
    if (sentToday >= maxPerDay || sentRecently > 0) {
      report.skipped.push({ key: e.dedupeKey, reason: sentToday >= maxPerDay ? "daily_cap" : "spacing" });
      continue;
    }
    const lock = pushPayload(e, s.locale);
    const notifId = await reserveNotification(db, s.userId, { kind: e.kind, title: lock.title, body: lock.body, url: e.url, dedupeKey: e.dedupeKey });
    if (!notifId) {
      report.skipped.push({ key: e.dedupeKey, reason: "duplicate_notification" });
      continue;
    }
    // Atomic claim shared with the assistant channel (0016): only the channel that wins the event sends it.
    const claim = await claimEvent(db, s.userId, e.dedupeKey, "push", notifId, s.now);
    if (claim === "lost") {
      await setNotificationStatus(db, notifId, "SKIPPED", "claimed by another channel");
      report.skipped.push({ key: e.dedupeKey, reason: "claimed_by_assistant" });
      continue;
    }
    const subs = await listPushSubs(db, s.userId);
    if (!subs.length) {
      await setNotificationStatus(db, notifId, "NO_SUBSCRIPTION");
      if (claim === "won") await releaseClaim(db, s.userId, e.dedupeKey, notifId);
      report.skipped.push({ key: e.dedupeKey, reason: "no_subscription" });
      continue;
    }
    let anyOk = false;
    let lastErr: string | null = null;
    for (const sub of subs) {
      // nid: lets the service worker report "opened"; eid: the event id shared with the app and the assistant.
      const r = await sendPush(sub, { title: lock.title, body: lock.body, url: e.url, tag: e.kind, nid: notifId, eid: e.dedupeKey }, keys!);
      await markPushResult(db, sub.id, r.ok, r.gone);
      if (r.ok) anyOk = true;
      else lastErr = r.error ?? `HTTP ${r.status}`;
    }
    await setNotificationStatus(db, notifId, anyOk ? "SENT" : "FAILED", anyOk ? null : lastErr);
    if (claim === "won") {
      if (anyOk) await markDelivered(db, s.userId, e.dedupeKey, "push", s.now);
      else await releaseClaim(db, s.userId, e.dedupeKey, notifId);
    }
    if (anyOk) {
      if (rec) await markChannel(db, s.userId, e.dedupeKey, "push");
      report.pushed.push(e.dedupeKey);
      pushedThisRun = true;
    }
  }
  return report;
}

/** Coach messages from the last 7 days and how many of them the user opened in the app. */
export async function engagement(db: D1Database, userId: string): Promise<{ sent7: number; read7: number }> {
  try {
    const r = await db
      .prepare(`SELECT COUNT(*) AS sent, SUM(read_at IS NOT NULL) AS rd FROM coach_messages WHERE user_id = ? AND role = 'coach' AND kind <> 'chat' AND created_at >= datetime('now', '-7 days')`)
      .bind(userId)
      .first<{ sent: number; rd: number | null }>();
    return { sent7: Number(r?.sent ?? 0), read7: Number(r?.rd ?? 0) };
  } catch {
    return { sent7: 0, read7: 0 };
  }
}

/** Last successful use of any active assistant key (Connect absent → null: FitPilot is the only channel). */
export async function assistantLastUsed(db: D1Database, userId: string): Promise<string | null> {
  try {
    const r = await db.prepare(`SELECT MAX(last_used_at) AS at FROM assistant_tokens WHERE user_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`).bind(userId).first<{ at: string | null }>();
    return r?.at ?? null;
  } catch {
    return null;
  }
}

export interface TickUser {
  userId: string;
  locale: "he" | "en";
  tz: string;
  name: string | null;
  profile: Snapshot["profile"] & { training_days_per_week: number | null };
}

export async function runForUser(db: D1Database, u: TickUser, now = new Date(), push = true): Promise<RunReport> {
  const s = await buildSnapshot(db, u, now);
  const x = await buildExtras(db, s);
  return deliverDue(db, s, x, { push });
}
