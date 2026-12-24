// "Personal or for the table, and how much did you eat?" — asked before a photo estimate.
// The vision model estimates what it SEES (the whole dish); the user ate a fraction of it.
import type { DetectedItem } from "./analyze";

export type Serving = "personal" | "shared";
const ALLOWED = [1, 0.5, 1 / 3];

/** Reads the two answers from the upload form. Anything unexpected → personal, all of it (the old behaviour). */
export function portionFrom(form: FormData | null): { serving: Serving; portion: number } {
  const serving: Serving = form?.get("serving") === "shared" ? "shared" : "personal";
  const raw = Number(form?.get("portion"));
  const portion = ALLOWED.find((a) => Math.abs(a - raw) < 0.01) ?? 1;
  return { serving, portion };
}

/** Scales each detected item's gram range by the eaten fraction (negative "count" markers are left alone). */
export function scaleDetected(items: DetectedItem[], portion: number): DetectedItem[] {
  if (!(portion > 0 && portion < 1)) return items;
  return items.map((it) =>
    it.grams_low > 0 && it.grams_high > 0
      ? { ...it, grams_low: Math.max(1, Math.round(it.grams_low * portion)), grams_high: Math.max(1, Math.round(it.grams_high * portion)) }
      : it
  );
}
