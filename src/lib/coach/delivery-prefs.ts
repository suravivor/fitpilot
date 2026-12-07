// Coach message delivery by scheduled PULL — FitPilot is the source of truth for WHEN assistants deliver.
// No assistant (Instinct, ChatGPT, …) hard-codes times: each reads get_delivery_preferences and follows it.
//
// Stored per user in user_settings.delivery_prefs_json (0014; NULL = defaults). Reused, not duplicated:
// timezone = user_profiles.timezone, quiet hours = user_settings.quiet_hours_start/end (the in-app setting),
// the queue = coordinationState().toDeliver, dedupe = report_delivery(eventId).
import { z } from "zod";
import { safeTz, localDate, localMinutes, hmToMinutes, inWindow } from "../time";

export const DEFAULT_PULL_TIMES = ["10:30", "13:45", "20:45"];
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const deliveryPrefsSchema = z
  .object({
    /** Local times at which an assistant pulls pending coach messages. */
    pullTimes: z.array(hm).min(1).max(6),
    /** At most this many messages per pull (the rest wait for the next pull, if still relevant). */
    maxPerPull: z.number().int().min(1).max(5),
    /** Pull delivery on/off (off = assistants deliver nothing on schedule). */
    enabled: z.boolean(),
    /** Quiet-hour exceptions for specific local dates: other hours, or quiet all day. */
    quietExceptions: z
      .array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), allDay: z.boolean().optional(), start: hm.optional(), end: hm.optional() }).strict())
      .max(30),
  })
  .strict();
export type DeliveryPrefsStored = z.infer<typeof deliveryPrefsSchema>;

export const DEFAULT_PREFS: DeliveryPrefsStored = { pullTimes: DEFAULT_PULL_TIMES, maxPerPull: 3, enabled: true, quietExceptions: [] };

/** Stored JSON → validated prefs (invalid or missing → defaults; times sorted and unique). */
export function parsePrefs(json: string | null | undefined): DeliveryPrefsStored {
  let raw: unknown = null;
  try { raw = json ? JSON.parse(json) : null; } catch { raw = null; }
  const r = deliveryPrefsSchema.safeParse(raw ? { ...DEFAULT_PREFS, ...(raw as object) } : DEFAULT_PREFS);
  const p = r.success ? r.data : DEFAULT_PREFS;
  return { ...p, pullTimes: [...new Set(p.pullTimes)].sort() };
}

export interface QuietHours { start: string | null; end: string | null }

/** Quiet window for a local date: an exception for that date wins over the everyday setting. */
export function quietFor(date: string, q: QuietHours, prefs: DeliveryPrefsStored): { allDay: boolean; start: string | null; end: string | null; exception: boolean } {
  const ex = prefs.quietExceptions.find((e) => e.date === date);
  if (ex) return { allDay: !!ex.allDay, start: ex.start ?? null, end: ex.end ?? null, exception: true };
  return { allDay: false, start: q.start, end: q.end, exception: false };
}

export function isQuietAt(now: Date, tz: string, q: QuietHours, prefs: DeliveryPrefsStored): boolean {
  const w = quietFor(localDate(now, tz), q, prefs);
  if (w.allDay) return true;
  if (!w.start || !w.end) return false;
  return inWindow(localMinutes(now, tz), hmToMinutes(w.start, 0), hmToMinutes(w.end, 0));
}

/** The next scheduled pull (local date + time) strictly after `now`. */
export function nextPull(now: Date, tz: string, prefs: DeliveryPrefsStored): { date: string; time: string } {
  const today = localDate(now, tz);
  const m = localMinutes(now, tz);
  const t = prefs.pullTimes.find((x) => hmToMinutes(x, 0) > m);
  if (t) return { date: today, time: t };
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return { date: d.toISOString().slice(0, 10), time: prefs.pullTimes[0] };
}

export async function readDeliveryPrefs(db: D1Database, userId: string): Promise<{ prefs: DeliveryPrefsStored; tz: string; quiet: QuietHours }> {
  let row: { delivery_prefs_json?: string | null; quiet_hours_start?: string | null; quiet_hours_end?: string | null } | null = null;
  try {
    row = await db.prepare(`SELECT delivery_prefs_json, quiet_hours_start, quiet_hours_end FROM user_settings WHERE user_id = ?`).bind(userId).first();
  } catch {
    // Before 0014: defaults, with the existing quiet hours.
    row = await db.prepare(`SELECT quiet_hours_start, quiet_hours_end FROM user_settings WHERE user_id = ?`).bind(userId).first();
  }
  const prof = await db.prepare(`SELECT timezone FROM user_profiles WHERE user_id = ?`).bind(userId).first<{ timezone: string | null }>();
  return { prefs: parsePrefs(row?.delivery_prefs_json), tz: safeTz(prof?.timezone), quiet: { start: row?.quiet_hours_start ?? "22:00", end: row?.quiet_hours_end ?? "07:00" } };
}

/** Saves only the delivery part (timezone and everyday quiet hours stay in their existing settings). */
export async function writeDeliveryPrefs(db: D1Database, userId: string, patch: Partial<DeliveryPrefsStored>): Promise<DeliveryPrefsStored> {
  const cur = (await readDeliveryPrefs(db, userId)).prefs;
  const next = deliveryPrefsSchema.parse({ ...cur, ...patch });
  next.pullTimes = [...new Set(next.pullTimes)].sort();
  await db.prepare(`UPDATE user_settings SET delivery_prefs_json = ? WHERE user_id = ?`).bind(JSON.stringify(next), userId).run();
  return next;
}
