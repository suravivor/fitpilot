// Weight trend math. A single weigh-in moves with water, salt and timing,
// so the coach only reasons about the smoothed trend — never one reading.

export interface WeighIn {
  date: string; // local 'YYYY-MM-DD'
  kg: number;
}

/** One value per date (average if several readings that day), ascending. */
export function dailyWeights(entries: Array<{ measured_at: string; value_kg: number }>): WeighIn[] {
  const map = new Map<string, number[]>();
  for (const e of entries) {
    const d = e.measured_at.slice(0, 10);
    map.set(d, [...(map.get(d) ?? []), e.value_kg]);
  }
  return [...map.entries()]
    .map(([date, v]) => ({ date, kg: v.reduce((a, b) => a + b, 0) / v.length }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function dayNum(d: string) {
  const [y, m, dd] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, dd) / 86_400_000;
}

/**
 * Exponentially smoothed trend (10%/day, Hacker's-Diet style), decaying
 * correctly across days without a weigh-in.
 */
/** A trend needs at least two days with a weigh-in; one weigh-in is shown as a weigh-in, never as a trend. */
export const MIN_TREND_DAYS = 2;
export function hasTrend(w: WeighIn[]): boolean {
  return w.length >= MIN_TREND_DAYS;
}

export function trendSeries(w: WeighIn[], alpha = 0.1): Array<WeighIn & { trend: number }> {
  const out: Array<WeighIn & { trend: number }> = [];
  let trend: number | null = null;
  let lastDay: number | null = null;
  for (const p of w) {
    const day = dayNum(p.date);
    if (trend == null || lastDay == null) trend = p.kg;
    else {
      const gap = Math.max(1, day - lastDay);
      const a = 1 - Math.pow(1 - alpha, gap);
      trend = trend + a * (p.kg - trend);
    }
    lastDay = day;
    out.push({ ...p, trend: Math.round(trend * 100) / 100 });
  }
  return out;
}

/** Least-squares slope of the readings over the window, in kg per week. */
export function weeklyRate(w: WeighIn[], endDate: string, windowDays = 21): { kgPerWeek: number; points: number; spanDays: number } | null {
  const end = dayNum(endDate);
  const pts = w.filter((p) => end - dayNum(p.date) <= windowDays && dayNum(p.date) <= end);
  if (pts.length < 4) return null;
  const xs = pts.map((p) => dayNum(p.date));
  const span = Math.max(...xs) - Math.min(...xs);
  if (span < 7) return null;
  const n = pts.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = pts.reduce((a, p) => a + p.kg, 0) / n;
  let num = 0,
    den = 0;
  pts.forEach((p, i) => {
    num += (xs[i] - mx) * (p.kg - my);
    den += (xs[i] - mx) ** 2;
  });
  if (den === 0) return null;
  return { kgPerWeek: Math.round((num / den) * 7 * 100) / 100, points: n, spanDays: span };
}
