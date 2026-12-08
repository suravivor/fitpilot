// Timezone-correct calendar math.
//
// Why this exists: 1.x used `new Date().toISOString().slice(0, 10)` (a UTC
// date) everywhere. For a user in Israel (UTC+2/+3) every meal logged
// between midnight and 02:00/03:00 landed on the previous day, and the
// "today" totals reset at 02:00/03:00 instead of midnight. Everything that
// means "the user's day" now goes through these helpers, which use the
// IANA zone stored on the profile (DST handled by Intl).

export const DEFAULT_TZ = "Asia/Jerusalem";

export function safeTz(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_TZ;
  }
}

function parts(date: Date, tz: string) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz(tz),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) out[p.type] = p.value;
  return out;
}

/** 'YYYY-MM-DD' of `date` as seen on a wall clock in `tz`. */
export function localDate(date: Date, tz: string): string {
  const p = parts(date, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

/** 'HH:MM' (24h) of `date` in `tz`. */
export function localTime(date: Date, tz: string): string {
  const p = parts(date, tz);
  return `${p.hour === "24" ? "00" : p.hour}:${p.minute}`;
}

/** Minutes since local midnight. */
export function localMinutes(date: Date, tz: string): number {
  const [h, m] = localTime(date, tz).split(":").map(Number);
  return h * 60 + m;
}

export function hmToMinutes(hm: string | null | undefined, fallback: number): number {
  if (!hm || !/^\d{1,2}:\d{2}$/.test(hm)) return fallback;
  const [h, m] = hm.split(":").map(Number);
  if (h > 23 || m > 59) return fallback;
  return h * 60 + m;
}

export function todayLocal(tz: string): string {
  return localDate(new Date(), tz);
}

/** Pure calendar arithmetic on 'YYYY-MM-DD' strings (no timezone involved). */
export function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, for a 'YYYY-MM-DD' calendar date. */
export function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Start of the user's week. Israel's week starts on Sunday, so that is
 * the default; the check-in and weekly report use the same boundary.
 */
export function weekStart(dateStr: string, startDay = 0): string {
  const wd = weekdayOf(dateStr);
  const diff = (wd - startDay + 7) % 7;
  return addDays(dateStr, -diff);
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function isValidDateStr(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Is local time `nowMin` inside a quiet window [start, end) that may wrap midnight? */
export function inWindow(nowMin: number, startMin: number, endMin: number): boolean {
  if (startMin === endMin) return false;
  return startMin < endMin ? nowMin >= startMin && nowMin < endMin : nowMin >= startMin || nowMin < endMin;
}

export function hebrewDayPart(minutes: number): "morning" | "noon" | "afternoon" | "evening" | "night" {
  if (minutes < 5 * 60) return "night";
  if (minutes < 12 * 60) return "morning";
  if (minutes < 15 * 60) return "noon";
  if (minutes < 18 * 60) return "afternoon";
  if (minutes < 22 * 60) return "evening";
  return "night";
}

/** The UTC instant of local midnight at the start of `dateStr` in `tz` (DST-correct). */
export function localMidnightUtc(dateStr: string, tz: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // Offset = wall clock in tz minus UTC; apply twice so a DST edge settles.
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(t), tz);
    const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour === "24" ? "0" : p.hour), Number(p.minute), Number(p.second));
    t = guess - (wall - t);
  }
  return new Date(t);
}

/** SQLite `datetime('now')` format, for comparing against default timestamps. */
export function sqlTime(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}
