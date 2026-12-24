// Check-in safety screen and escalation (item 3) — the rules of draft 1, approved 2026-12-24.
// Principles: the coach never diagnoses or treats; on a warning sign it stops, refers, and does not carry on as if
// nothing happened. No shaming. When there are signs of distress around eating, no calorie / weight / deficit
// numbers are shown. In doubt, the higher level. Emergency numbers verified 2026-12-24: 101 (Magen David Adom,
// medical emergencies) and 1201 (ER"N, emotional first aid, around the clock).
import { newId } from "@/lib/ids";

export type Level = 0 | 1 | 2 | 3;
export type Reason =
  // level 3
  | "chest_breath_faint" // chest pain, shortness of breath or fainting during / after training
  | "self_harm" // talk of self-harm or not wanting to live (detected in the free text)
  | "dehydration" // severe dehydration signs (dizziness, confusion, almost no urine)
  // level 2
  | "pain_persistent" // same joint, more than 3 days or getting worse
  | "fast_loss_3w" // > 1% body weight per week, 3 weeks in a row (from the weigh-ins)
  | "eating_loss_of_control" // extreme hunger or eating out of control, recurring
  | "compensating" // skipping meals to "make up"
  | "short_sleep" // under 5 hours, 3 nights in a row
  | "extreme_fatigue" // extreme fatigue that doesn't pass
  | "cycle_change" // significant change in the menstrual cycle
  // level 1
  | "poor_sleep"
  | "low_energy"
  | "high_hunger"
  | "low_adherence";

export const LEVEL_OF: Record<Reason, Level> = {
  chest_breath_faint: 3, self_harm: 3, dehydration: 3,
  pain_persistent: 2, fast_loss_3w: 2, eating_loss_of_control: 2, compensating: 2, short_sleep: 2, extreme_fatigue: 2, cycle_change: 2,
  poor_sleep: 1, low_energy: 1, high_hunger: 1, low_adherence: 1,
};
export const EATING_REASONS: Reason[] = ["eating_loss_of_control", "compensating"];

export interface SafetyAnswers {
  sleepHours?: number | null; // average per night this week
  shortNights?: number | null; // nights under 5 h in a row (0–7)
  pain?: { area: string; days: "1-2" | "3+"; worse: boolean } | null;
  flags?: Array<"chest_breath_faint" | "dehydration" | "eating_loss_of_control" | "compensating" | "extreme_fatigue" | "cycle_change">;
  // existing 1–5 scales and 0–100 adherence
  energy?: number | null;
  sleep?: number | null;
  hunger?: number | null;
  adherence?: number | null;
  note?: string | null;
}

// Conservative phrases for the free text. A miss is possible, so the in-app copy always offers 1201 at level 3,
// and a free-text match errs toward showing help.
const SELF_HARM = [/לפגוע בעצמי/, /פגיעה עצמית/, /לא רוצה לחיות/, /אין טעם לחיות/, /להתאבד/, /התאבדות/, /kill myself/i, /suicid/i, /self[- ]?harm/i, /don'?t want to live/i, /end my life/i];

export function selfHarmIn(text: string | null | undefined): boolean {
  if (!text) return false;
  return SELF_HARM.some((re) => re.test(text));
}

/** Weekly rates (kg/week, oldest→newest) → three most recent all faster than 1% loss? */
export function fastLoss3Weeks(weeklyRates: number[], weightKg: number | null): boolean {
  if (!weightKg || weeklyRates.length < 3) return false;
  const lim = -weightKg * 0.01;
  return weeklyRates.slice(-3).every((r) => r < lim);
}

export function evaluate(a: SafetyAnswers, ctx: { fastLoss3w?: boolean } = {}): { level: Level; reasons: Reason[] } {
  const r = new Set<Reason>();
  for (const f of a.flags ?? []) r.add(f);
  if (selfHarmIn(a.note)) r.add("self_harm");
  if (a.pain && (a.pain.days === "3+" || a.pain.worse)) r.add("pain_persistent");
  if (ctx.fastLoss3w) r.add("fast_loss_3w");
  if ((a.shortNights ?? 0) >= 3) r.add("short_sleep");
  if (a.sleep != null && a.sleep <= 2) r.add("poor_sleep");
  if (a.sleepHours != null && a.sleepHours < 6 && !r.has("short_sleep")) r.add("poor_sleep");
  if (a.energy != null && a.energy <= 2) r.add("low_energy");
  if (a.hunger != null && a.hunger >= 4) r.add("high_hunger");
  if (a.adherence != null && a.adherence < 50) r.add("low_adherence");
  const reasons = [...r].sort((x, y) => LEVEL_OF[y] - LEVEL_OF[x]);
  const level = (reasons.length ? Math.max(...reasons.map((x) => LEVEL_OF[x])) : 0) as Level;
  return { level, reasons };
}

/** What the user sees, per reason — plain Hebrew, no diagnosis, no numbers about eating. */
export const RESPONSE: Record<Reason, { he: string; who?: string }> = {
  chest_breath_faint: { he: "כאב בחזה, קוצר נשימה או עילפון זה לא משהו לחכות איתו. פנו עכשיו למד\"א בטלפון 101 או לחדר מיון.", who: "101" },
  dehydration: { he: "סימנים של התייבשות קשה צריכים טיפול עכשיו. פנו למד\"א בטלפון 101 או לחדר מיון.", who: "101" },
  self_harm: { he: "נשמע שקשה לך עכשיו. אפשר לדבר עכשיו עם ער\"ן בטלפון 1201, בכל שעה, בלי לשלם ובאנונימיות. בסכנה מיידית: מד\"א 101.", who: "1201" },
  pain_persistent: { he: "כאב שנמשך יותר מ-3 ימים או מחמיר באותו מקום — כדאי להיבדק אצל רופא/ה או פיזיותרפיסט/ית. עד אז לא נעלה עומס על האזור הזה." },
  fast_loss_3w: { he: "המשקל יורד מהר מ-1% בשבוע כבר שלושה שבועות. כדאי להתייעץ עם רופא/ה או דיאטנית. עד אז לא נעמיק את הגירעון." },
  eating_loss_of_control: { he: "רעב קיצוני או אכילה שיוצאת משליטה, שחוזרים — זה משהו ששווה לדבר עליו עם רופא/ה או דיאטנית. לא נציג כרגע יעדי קלוריות או גירעון." },
  compensating: { he: "דילוג על ארוחות כדי לפצות הוא סימן לעצור ולהתייעץ עם רופא/ה או דיאטנית. לא נציג כרגע יעדי קלוריות או גירעון." },
  short_sleep: { he: "שלושה לילות ומעלה של פחות מ-5 שעות שינה — כדאי לבדוק את זה עם רופא/ה. בינתיים לא נעלה עומס ולא נעמיק גירעון." },
  extreme_fatigue: { he: "עייפות קיצונית שלא חולפת שווה בדיקה אצל רופא/ה. בינתיים לא נעלה עומס ולא נעמיק גירעון." },
  cycle_change: { he: "שינוי משמעותי במחזור החודשי שווה בדיקה אצל רופא/ה. בינתיים לא נעמיק גירעון." },
  poor_sleep: { he: "השינה הייתה פחות טובה. היום נקל: אימון קל או יום התאוששות, ופחות גירעון." },
  low_energy: { he: "האנרגיה נמוכה. נקל קצת השבוע — זה חלק מהתהליך." },
  high_hunger: { he: "הרעב גבוה מהרגיל. לא נעמיק גירעון השבוע, ונוסיף חלבון וירקות לשובע." },
  low_adherence: { he: "השבוע היה פחות מסודר. זה קורה — נתחיל מצעד קטן אחד." },
};

export async function activeHold(db: D1Database, userId: string): Promise<{ id: string; level: 2 | 3; reasons: Reason[]; startedAt: string } | null> {
  const r = await db
    .prepare(`SELECT id, level, reasons_json, started_at FROM safety_holds WHERE user_id = ? AND cleared_at IS NULL ORDER BY level DESC, started_at DESC LIMIT 1`)
    .bind(userId)
    .first<{ id: string; level: 2 | 3; reasons_json: string; started_at: string }>();
  return r ? { id: r.id, level: r.level, reasons: JSON.parse(r.reasons_json), startedAt: r.started_at } : null;
}

/** Saves the check-in's safety result and opens / clears holds. Level 2 holds last until a check-in without them. */
export async function recordSafety(db: D1Database, userId: string, weekStart: string, answers: SafetyAnswers, result: { level: Level; reasons: Reason[] }, now = new Date()) {
  const iso = now.toISOString();
  const stmts = [
    db
      .prepare(`INSERT INTO checkin_safety (id, user_id, week_start, answers_json, level, reasons_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(newId("cks"), userId, weekStart, JSON.stringify({ ...answers, note: answers.note ? "[text]" : null }), result.level, JSON.stringify(result.reasons), iso),
    // A new check-in decides level 2 afresh; level 3 is cleared only by the user ("I'm OK").
    db.prepare(`UPDATE safety_holds SET cleared_at = ?, cleared_by = 'checkin' WHERE user_id = ? AND level = 2 AND cleared_at IS NULL`).bind(iso, userId),
  ];
  const l2 = result.reasons.filter((x) => LEVEL_OF[x] === 2);
  const l3 = result.reasons.filter((x) => LEVEL_OF[x] === 3);
  if (l2.length) stmts.push(db.prepare(`INSERT INTO safety_holds (id, user_id, level, reasons_json, started_at) VALUES (?, ?, 2, ?, ?)`).bind(newId("shd"), userId, JSON.stringify(l2), iso));
  if (l3.length) stmts.push(db.prepare(`INSERT INTO safety_holds (id, user_id, level, reasons_json, started_at) VALUES (?, ?, 3, ?, ?)`).bind(newId("shd"), userId, JSON.stringify(l3), iso));
  await db.batch(stmts);
}

export async function clearUrgentHold(db: D1Database, userId: string, now = new Date()): Promise<boolean> {
  const r = await db.prepare(`UPDATE safety_holds SET cleared_at = ?, cleared_by = 'user' WHERE user_id = ? AND level = 3 AND cleared_at IS NULL`).bind(now.toISOString(), userId).run();
  return (r.meta.changes ?? 0) > 0;
}
