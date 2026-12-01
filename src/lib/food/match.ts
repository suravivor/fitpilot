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
  const overlap = qTokens.filter((t) => tTokens.some((x) => x === t || (t.length >= 4 && x.startsWith(t)) || (x.length >= 4 && t.startsWith(x))));
  if (overlap.length === 0) return 0;
  const union = new Set([...qTokens, ...tTokens]).size;
  return 0.6 * (overlap.length / union) + 0.1;
}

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
    if (food.source === "OFF" || food.source === "MOH" || food.verified) best += 0.02;
    scored.push({ food, score: Math.min(1, best) });
  }
  scored.sort((a, b) => b.score - a.score || a.food.name.length - b.food.name.length);
  return scored.slice(0, limit);
}

/** Below this, a match is offered as a suggestion but not auto-selected. */
export const AUTO_MATCH_THRESHOLD = 0.62;
