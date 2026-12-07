export interface FoodLite {
  id: string;
  name: string;
  calories_per_100: number;
  protein_per_100: number;
  carbs_per_100: number;
  fat_per_100: number;
  serving_g?: number | null;
  serving_label?: string | null;
  units?: string | null;
  alcohol_per_100?: number | null;
  source?: string | null;
  verified?: number | null;
  user_id?: string | null;
}

/** The household unit the user picked in AmountPicker (grams remain the source of truth). */
export interface ChosenUnit {
  label: string;
  count: number;
}

export type Slot = "breakfast" | "lunch" | "dinner" | "snack";

export const SLOT_LABEL: Record<Slot, { he: string; en: string }> = {
  breakfast: { he: "בוקר", en: "Breakfast" },
  lunch: { he: "צהריים", en: "Lunch" },
  dinner: { he: "ערב", en: "Dinner" },
  snack: { he: "נשנושים", en: "Snacks" },
};

export function slotNow(): Slot {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  if (h >= 4 && h < 11) return "breakfast";
  if (h >= 11 && h < 16) return "lunch";
  if (h >= 17.5 && h < 22.5) return "dinner";
  return "snack";
}

export function sourceLabel(src: string | null | undefined, lang: "he" | "en"): string {
  switch (src) {
    case "OFF":
      return lang === "he" ? "ברקוד · Open Food Facts (© Open Food Facts contributors, ODbL) · לא מאומת" : "Barcode · Open Food Facts (© Open Food Facts contributors, ODbL) · unverified";
    case "USER":
      return lang === "he" ? "המזון שלי" : "My food";
    case "MOH":
      return lang === "he" ? "מאגר משרד הבריאות" : "Ministry of Health DB";
    default:
      return lang === "he" ? "ערכי ייחוס כלליים" : "Generic reference";
  }
}
