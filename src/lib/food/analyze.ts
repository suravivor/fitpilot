// Nutrition Vision pipeline.
//
//   1. AI identifies foods and estimates a gram RANGE (never calories).
//   2. Each item is matched to the food database (user corrections first).
//   3. Calories/macros are computed deterministically from the match.
//   4. The user confirms or edits; only then is anything logged.
//
// Items the database can't match are returned as "unmatched" with no
// numbers at all — the user picks a food or types values. The model is
// never allowed to fill that gap with invented nutrition values.
import { z } from "zod";
import { extractJson, runText, runVision } from "../ai/run";
import { macrosFor, roundGrams, type FoodRef, type Macros } from "./calc";
import { AUTO_MATCH_THRESHOLD, normalize, rankFoods } from "./match";
import type { Correction } from "../repo/foods";

// ── Model output contract ───────────────────────────────────────────────

const itemSchema = z.object({
  name_he: z.string().min(1).max(80),
  name_en: z.string().max(80).optional().nullable(),
  preparation: z.string().max(40).optional().nullable(),
  grams_low: z.coerce.number().min(1).max(2000),
  grams_high: z.coerce.number().min(1).max(2500),
  confidence: z.coerce.number().min(0).max(1).optional().default(0.5),
});

const visionSchema = z.object({
  is_food: z.boolean().optional().default(true),
  items: z.array(z.unknown()).max(20).optional().default([]),
  notes: z.string().max(300).optional().nullable(),
});

export type DetectedItem = z.infer<typeof itemSchema>;

export function parseDetection(raw: string): { isFood: boolean; items: DetectedItem[]; notes: string | null } | null {
  const data = extractJson(raw);
  const top = Array.isArray(data) ? { items: data } : data;
  const parsed = visionSchema.safeParse(top);
  if (!parsed.success) return null;
  const items: DetectedItem[] = [];
  for (const it of parsed.data.items) {
    const r = itemSchema.safeParse(it);
    if (!r.success) continue; // drop malformed items, keep the rest
    const lo = Math.min(r.data.grams_low, r.data.grams_high);
    const hi = Math.max(r.data.grams_low, r.data.grams_high);
    items.push({ ...r.data, grams_low: lo, grams_high: hi });
  }
  return { isFood: parsed.data.is_food !== false, items: items.slice(0, 12), notes: parsed.data.notes ?? null };
}

const SYSTEM = `You analyse meal photos for a nutrition app used in Israel.
Your ONLY job: list each separate food on the plate and estimate its weight in grams as a range.
Never output calories, protein, carbs or fat — another system computes those.
Rules:
- Separate every component: e.g. chicken breast, rice, tahini and salad are four items.
- Include visible oil, sauces, spreads, dressings and toppings as their own items when you can see them.
- Use common Israeli Hebrew food names (e.g. "חזה עוף", "אורז לבן מבושל", "טחינה", "סלט ירקות", "פיתה", "קוטג'").
- Estimate grams using visual cues (a dinner plate is ~26 cm, a fork ~19 cm). Give an honest range: wider when unsure.
- confidence (0-1) reflects how sure you are about BOTH what it is and how much.
- If the photo contains no food, return is_food=false and an empty list.
Respond with JSON only, no prose.`;

const USER_PROMPT = `Return exactly this JSON shape:
{"is_food": true, "items": [{"name_he": "חזה עוף", "name_en": "chicken breast", "preparation": "grilled", "grams_low": 140, "grams_high": 180, "confidence": 0.8}], "notes": "optional short note"}`;

export async function detectFromPhoto(ai: Ai, image: Uint8Array, contentType: string) {
  const res = await runVision(ai, image, contentType, SYSTEM, USER_PROMPT);
  return { ...res, parsed: res.text ? parseDetection(res.text) : null };
}

const TEXT_SYSTEM = `You convert a short meal description (Hebrew or English) into a list of foods with estimated grams for a nutrition app in Israel.
Never output calories or macros. Use common Israeli Hebrew food names. Use typical Israeli portion sizes when an amount isn't given
(e.g. "פיתה" ≈ 75 g, "ביצה" ≈ 50 g, "כף טחינה" ≈ 15 g, "גביע קוטג'" = 250 g). Respond with JSON only.`;

export async function detectFromText(ai: Ai, text: string) {
  const res = await runText(
    ai,
    [
      { role: "system", content: TEXT_SYSTEM },
      { role: "user", content: `${USER_PROMPT}\n\nMeal description: """${text.slice(0, 500)}"""` },
    ],
    { maxTokens: 700, temperature: 0.1 }
  );
  return { ...res, parsed: res.text ? parseDetection(res.text) : null };
}

/**
 * Deterministic fallback for typed/spoken descriptions when no model
 * answers: split on commas / "ו" / "+" and match each piece, using the
 * food's typical serving (or 100 g) as the amount.
 */
export function naiveSplit(text: string): DetectedItem[] {
  const NUM_WORDS: Record<string, number> = { אחת: 1, אחד: 1, שתי: 2, שני: 2, שתיים: 2, שלוש: 3, שלושה: 3, ארבע: 4, ארבעה: 4, חצי: 0.5 };
  return text
    .split(/,|\+|\n|(?:\s|^)ו(?=[֐-׿])|\sand\s|\sעם\s/g)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, 10)
    .map((piece) => {
      let count = 1;
      let grams: number | null = null;
      const g = piece.match(/(\d+(?:\.\d+)?)\s*(?:גרם|ג׳|ג'|gr|g)\b/i);
      if (g) grams = Number(g[1]);
      const n = piece.match(/^(\d+(?:\.\d+)?)\s/);
      if (!g && n) count = Number(n[1]);
      for (const [w, v] of Object.entries(NUM_WORDS)) if (new RegExp(`(^|\\s)${w}(\\s|$)`).test(piece)) count = v;
      const name = piece
        .replace(/(\d+(?:\.\d+)?)\s*(?:גרם|ג׳|ג'|gr|g)\b/gi, "")
        .replace(/^\d+(?:\.\d+)?\s/, "")
        .replace(/(^|\s)(אחת|אחד|שתי|שני|שתיים|שלוש|שלושה|ארבע|ארבעה|חצי)(?=\s|$)/g, " ")
        .trim();
      // grams_low/high = -count marks "use the matched food's serving × count"
      return { name_he: name || piece, name_en: null, preparation: null, grams_low: grams ?? -count, grams_high: grams ?? -count, confidence: 0.5 } as unknown as DetectedItem;
    });
}

// ── Matching + deterministic calculation ────────────────────────────────

export interface AnalyzedItem {
  key: string;
  detectedName: string;
  preparation: string | null;
  gramsLow: number;
  gramsHigh: number;
  grams: number; // suggested amount (editable)
  aiConfidence: number;
  match: {
    foodId: string;
    name: string;
    source: string | null;
    per100: Pick<FoodRef, "calories_per_100" | "protein_per_100" | "carbs_per_100" | "fat_per_100">;
    servingG: number | null;
    servingLabel: string | null;
    score: number;
    fromCorrection: boolean;
  } | null;
  suggestions: Array<{ foodId: string; name: string; score: number }>;
  macros: Macros | null; // null when unmatched — never invented
  caloriesRange: [number, number] | null;
  confidence: "HIGH" | "MEDIUM" | "LOW";
}

export interface Analysis {
  items: AnalyzedItem[];
  totals: Macros;
  clarification: { itemKey: string; question: string } | null;
  unmatchedCount: number;
}

function combinedConfidence(ai: number, matchScore: number | null): "HIGH" | "MEDIUM" | "LOW" {
  if (matchScore == null || matchScore < AUTO_MATCH_THRESHOLD || ai < 0.45) return "LOW";
  if (ai >= 0.75 && matchScore >= 0.85) return "HIGH";
  return "MEDIUM";
}

export function analyze(
  detected: DetectedItem[],
  foods: FoodRef[],
  corrections: Map<string, Correction>,
  locale: "he" | "en"
): Analysis {
  const byId = new Map(foods.map((f) => [f.id, f]));
  const items: AnalyzedItem[] = detected.map((d, idx) => {
    const corr = corrections.get(normalize(d.name_he)) ?? (d.name_en ? corrections.get(normalize(d.name_en)) : undefined);
    const ranked = rankFoods(d.name_he, foods, 5);
    if (d.name_en) {
      for (const s of rankFoods(d.name_en, foods, 3)) if (!ranked.some((r) => r.food.id === s.food.id)) ranked.push(s);
      ranked.sort((a, b) => b.score - a.score);
    }

    let food: FoodRef | undefined;
    let score = 0;
    let fromCorrection = false;
    if (corr?.food_item_id && byId.has(corr.food_item_id)) {
      food = byId.get(corr.food_item_id);
      score = 0.95;
      fromCorrection = true;
    } else if (ranked[0] && ranked[0].score >= AUTO_MATCH_THRESHOLD) {
      food = ranked[0].food;
      score = ranked[0].score;
    }

    // Negative grams come from naiveSplit: "count × the food's serving".
    let lo = d.grams_low;
    let hi = d.grams_high;
    if (lo < 0) {
      const count = -lo;
      const base = food?.serving_g ?? 100;
      lo = hi = Math.round(base * count);
    }
    let grams = roundGrams((lo + hi) / 2);
    // The user's own typical portion for this label wins inside the AI range
    // (or replaces it when the range is a guess from text).
    if (fromCorrection && corr?.typical_grams && corr.typical_grams > 0) grams = roundGrams(corr.typical_grams);

    const macros = food ? macrosFor(food, grams) : null;
    const range: [number, number] | null = food
      ? [macrosFor(food, lo).calories, macrosFor(food, hi).calories]
      : null;

    return {
      key: `i${idx}`,
      detectedName: d.name_he,
      preparation: d.preparation ?? null,
      gramsLow: Math.round(lo),
      gramsHigh: Math.round(hi),
      grams,
      aiConfidence: d.confidence ?? 0.5,
      match: food
        ? {
            foodId: food.id,
            name: food.name,
            source: food.source ?? null,
            per100: {
              calories_per_100: food.calories_per_100,
              protein_per_100: food.protein_per_100,
              carbs_per_100: food.carbs_per_100,
              fat_per_100: food.fat_per_100,
            },
            servingG: food.serving_g ?? null,
            servingLabel: food.serving_label ?? null,
            score: Math.round(score * 100) / 100,
            fromCorrection,
          }
        : null,
      suggestions: ranked
        .filter((r) => r.food.id !== food?.id)
        .slice(0, 4)
        .map((r) => ({ foodId: r.food.id, name: r.food.name, score: Math.round(r.score * 100) / 100 })),
      macros,
      caloriesRange: range,
      confidence: combinedConfidence(d.confidence ?? 0.5, food ? score : null),
    };
  });

  const matched = items.filter((i) => i.macros);
  const totals = matched.reduce(
    (a, i) => ({
      calories: a.calories + i.macros!.calories,
      protein: Math.round((a.protein + i.macros!.protein) * 10) / 10,
      carbs: Math.round((a.carbs + i.macros!.carbs) * 10) / 10,
      fat: Math.round((a.fat + i.macros!.fat) * 10) / 10,
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 }
  );

  // Ask ONE focused question: about the item whose calorie range is widest
  // (where a correction changes the total the most). No question when every
  // range is narrow.
  let clarification: Analysis["clarification"] = null;
  const widest = matched
    .filter((i) => i.caloriesRange && i.gramsHigh > i.gramsLow)
    .sort((a, b) => b.caloriesRange![1] - b.caloriesRange![0] - (a.caloriesRange![1] - a.caloriesRange![0]))[0];
  if (widest && widest.caloriesRange![1] - widest.caloriesRange![0] >= 70) {
    clarification = {
      itemKey: widest.key,
      question:
        locale === "he"
          ? `נראה שמדובר בכ-${widest.gramsLow}–${widest.gramsHigh} גרם ${widest.match!.name}. זה קרוב לכמות?`
          : `This looks like about ${widest.gramsLow}–${widest.gramsHigh} g of ${widest.match!.name}. Is that close?`,
    };
  }

  return { items, totals, clarification, unmatchedCount: items.length - matched.length };
}
