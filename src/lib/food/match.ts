// Matches free text (a vision label, a voice/typed description, a search
// query) to reference foods. Pure functions, no I/O — the caller supplies
// the candidate list. Hebrew-aware: strips niqqud and geresh variants and
// folds final letters, so "קוטג׳", "קוטג'" and "קוטג" all match.
import type { FoodRef } from "./calc";

const FINALS: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[֑-ׇ]/g, "") // niqqud & cantillation
    .replace(/[׳'`"״”“’]/g, "")
    .replace(/[ךםןףץ]/g, (c) => FINALS[c] ?? c)
    .replace(/[^\p{L}\p{N}%]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Words that describe preparation/portion rather than identity.
const STOP = new Set(
  [
    "של", "עם", "בלי", "ו", "קצת", "מנה", "צלחת", "חתיכה", "חתיכות", "פרוסה", "פרוסות", "כוס", "כף", "כפות",
    "the", "a", "of", "with", "and", "some", "piece", "slice", "plate", "bowl", "cup", "portion",
  ].map(normalize)
);

function tokens(s: string): string[] {
  return normalize(s)
    .split(" ")
    .filter((t) => t && !STOP.has(t));
}

function termsOf(food: FoodRef): string[] {
  const list = [food.name, food.name_en ?? "", ...(food.aliases ? food.aliases.split("|") : [])];
  return list.map(normalize).filter(Boolean);
}

/** Similarity of query to one term, 0..1. */
function termScore(q: string, qTokens: string[], term: string): number {
  if (!term) return 0;
  if (q === term) return 1;
  // Strip leading Hebrew definite article "ה" for comparison.
  const qNoHe = q.replace(/(^| )ה(?=\p{L}{2})/gu, "$1");
  if (qNoHe === term) return 0.98;
  if (term.length >= 3 && (` ${q} `.includes(` ${term} `) || ` ${qNoHe} `.includes(` ${term} `))) {
    // query contains the whole term ("חזה עוף בגריל" ⊃ "חזה עוף")
    return 0.75 + 0.2 * Math.min(1, term.length / Math.max(q.length, 1));
  }
  if (q.length >= 3 && ` ${term} `.includes(` ${q} `)) return 0.7;
  const tTokens = term.split(" ");
  const exact = qTokens.filter((t) => tTokens.some((x) => x === t || (t.length >= 4 && x.startsWith(t)) || (x.length >= 4 && t.startsWith(x))));
  // Spelling slips ("קוטגי", "יגורט"): one edit away on words of 4+ letters, two on long words. Worth a little less than an exact word.
  const fuzzy = qTokens.filter((t) => !exact.includes(t) && tTokens.some((x) => typoNear(t, x)));
  if (exact.length === 0 && fuzzy.length === 0) return 0;
  const union = new Set([...qTokens, ...tTokens]).size;
  return 0.6 * ((exact.length + 0.8 * fuzzy.length) / union) + 0.1;
}

/** True when two words differ by at most one edit (two for words of 8+ letters). Short words never count. */
export function typoNear(a: string, b: string): boolean {
  if (a.length < 4 || b.length < 4) return false;
  const max = Math.min(a.length, b.length) >= 8 ? 2 : 1;
  if (Math.abs(a.length - b.length) > max) return false;
  // Damerau-Levenshtein (adjacent swaps count as one edit), cut off early.
  const prev2: number[] = new Array(b.length + 1).fill(0);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return false;
    prev2.splice(0, prev2.length, ...prev);
    prev = cur;
  }
  return prev[b.length] <= max;
}

export type Reliability = "verified" | "moh" | "usda" | "external" | "own" | "estimate";

/** How much to trust a food's values. Shown next to every search result. */
export function reliabilityOf(food: Pick<FoodRef, "source" | "verified" | "user_id">): Reliability {
  if (food.source === "OFF") return "external";
  if (food.source === "MOH") return "moh";
  if (food.source === "USDA") return "usda";
  if (food.verified || food.source === "MOH") return "verified";
  if (food.user_id) return "own";
  return "estimate";
}

export const RELIABILITY_LABEL: Record<Reliability, { he: string; en: string }> = {
  verified: { he: "מאומת", en: "Verified" },
  usda: { he: "מאומת · USDA", en: "Verified · USDA" },
  moh: { he: "מאומת · משרד הבריאות", en: "Verified · Israeli Ministry of Health" },
  external: { he: "מקור חיצוני: Open Food Facts, לא מאומת", en: "External: Open Food Facts, unverified" },
  own: { he: "מזון אישי", en: "Your food" },
  estimate: { he: "ערך ממוצע (אומדן)", en: "Typical value (estimate)" },
};

export interface Scored {
  food: FoodRef;
  score: number;
}

export function rankFoods(query: string, foods: FoodRef[], limit = 8): Scored[] {
  const q = normalize(query);
  if (!q) return [];
  const qt = tokens(query);
  const scored: Scored[] = [];
  for (const food of foods) {
    let best = 0;
    for (const term of termsOf(food)) best = Math.max(best, termScore(q, qt, term));
    if (best <= 0) continue;
    // Prefer the user's own foods, then barcode/official data, then generic.
    if (food.user_id) best += 0.04;
    // Small boost for official/verified data only. Open Food Facts is crowd-sourced: no boost.
    if (food.source === "MOH" || food.source === "USDA" || food.verified) best += 0.02;
    scored.push({ food, score: Math.min(1, best) });
  }
  scored.sort((a, b) => b.score - a.score || a.food.name.length - b.food.name.length);
  return scored.slice(0, limit);
}

/** Below this, a match is offered as a suggestion but not auto-selected. */
export const AUTO_MATCH_THRESHOLD = 0.62;
