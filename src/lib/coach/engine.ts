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
import { deliveredByAssistant, deliveredTopicsSince } from "./coordination";
import { getVar } from "../cf";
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
import { evaluateNudges, type CoachEvent, type Extras } from "./rules";
import { COMBO_FOOD_IDS, nextMealTarget, suggestMeals } from "./suggest";
import { defaultSlotFor } from "../repo/meals";
import { hmToMinutes, inWindow, sqlTime, weekStart } from "../time";
import { sendPush, type VapidKeys } from "../push/webpush";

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
  };
}

export function vapidKeys(): VapidKeys | null {
  const publicKey = getVar("VAPID_PUBLIC_KEY");
  const privateKey = getVar("VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: getVar("VAPID_SUBJECT") ?? "mailto:fitpilot@example.com" };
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
}

/** Deliver due events. `push=false` → in-app inbox only (e.g. when the user opens the app). */
export async function deliverDue(db: D1Database, s: Snapshot, x: Extras, opts: { push: boolean }): Promise<RunReport> {
  const report: RunReport = { userId: s.userId, generated: [], pushed: [], skipped: [] };
  if (s.settings.proactive_coaching_enabled !== 1) return report;

  const events = evaluateNudges(s, x);
  if (!events.length) return report;

  const quietStart = hmToMinutes(s.settings.quiet_hours_start, 22 * 60);
  const quietEnd = hmToMinutes(s.settings.quiet_hours_end, 7 * 60);
  const quiet = inWindow(s.minutes, quietStart, quietEnd);
  const keys = opts.push ? vapidKeys() : null;
  const dayStartUtc = new Date(s.now.getTime() - s.minutes * 60_000);
  const maxPerDay = Math.max(0, Math.min(8, s.settings.max_daily_notifications ?? 3));
  let pushedThisRun = false;
  // Reminders the user's assistant already delivered today (e.g. on WhatsApp) are not repeated.
  const delivered = await deliveredTopicsSince(db, s.userId, dayStartUtc);

  for (const e of events) {
    if (deliveredByAssistant(e.dedupeKey, delivered)) {
      report.skipped.push({ key: e.dedupeKey, reason: "delivered_by_assistant" });
      continue;
    }
    const msg = await addMessage(db, s.userId, { role: "coach", kind: e.kind, body: `${e.title}\n${e.body}`, data: { ...e.data, url: e.url }, dedupeKey: e.dedupeKey });
    if (!msg) {
      report.skipped.push({ key: e.dedupeKey, reason: "already_delivered" });
      continue;
    }
    report.generated.push(e.dedupeKey);

    if (!opts.push) continue;
    const reason = !keys
      ? "push_not_configured"
      : s.settings.notifications_enabled !== 1
      ? "notifications_off"
      : !categoryAllowed(s, e)
      ? "category_off"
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
    const notifId = await reserveNotification(db, s.userId, { kind: e.kind, title: e.title, body: e.body, url: e.url, dedupeKey: e.dedupeKey });
    if (!notifId) {
      report.skipped.push({ key: e.dedupeKey, reason: "duplicate_notification" });
      continue;
    }
    const subs = await listPushSubs(db, s.userId);
    if (!subs.length) {
      await setNotificationStatus(db, notifId, "NO_SUBSCRIPTION");
      report.skipped.push({ key: e.dedupeKey, reason: "no_subscription" });
      continue;
    }
    let anyOk = false;
    let lastErr: string | null = null;
    for (const sub of subs) {
      const r = await sendPush(sub, { title: e.title, body: e.body, url: e.url, tag: e.kind }, keys!);
      await markPushResult(db, sub.id, r.ok, r.gone);
      if (r.ok) anyOk = true;
      else lastErr = r.error ?? `HTTP ${r.status}`;
    }
    await setNotificationStatus(db, notifId, anyOk ? "SENT" : "FAILED", anyOk ? null : lastErr);
    if (anyOk) {
      report.pushed.push(e.dedupeKey);
      pushedThisRun = true;
    }
  }
  return report;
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
