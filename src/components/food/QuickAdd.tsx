"use client";
// Task 2.1: log a one-off item straight into the diary, in one screen, without creating a food.
// "Save as a food" is a separate, optional action (grams/ml only, so per-100 g values exist).
import { useState } from "react";
import { energyFromMacros, manualMacrosConsistent } from "@/lib/food/calc";
import { L, type Lang } from "@/lib/i18n-inline";
import { Button } from "../ui/Button";

const UNITS = [
  { v: "g", he: "גרם", en: "g" },
  { v: "ml", he: 'מ"ל', en: "ml" },
  { v: "יחידה", he: "יחידה", en: "unit" },
  { v: "מנה", he: "מנה", en: "serving" },
  { v: "בקבוק", he: "בקבוק", en: "bottle" },
  { v: "פחית", he: "פחית", en: "can" },
  { v: "כוס", he: "כוס", en: "cup" },
  { v: "פרוסה", he: "פרוסה", en: "slice" },
] as const;

export interface QuickAddItem {
  foodId: null;
  name: string;
  grams: number;
  unit: "g" | "ml";
  unitLabel?: string;
  unitCount?: number;
  estimated: boolean;
  manual: { calories: number; protein: number; carbs: number; fat: number; alcohol?: number };
}

const num = (s: string) => (s.trim() === "" ? 0 : Number(s.replace(",", ".")));

export default function QuickAdd({
  lang,
  busy,
  onAdd,
}: {
  lang: Lang;
  busy?: boolean;
  /** Returns true when the item was saved. */
  onAdd: (item: QuickAddItem, saveAsFood: boolean) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("1");
  const [unit, setUnit] = useState<(typeof UNITS)[number]["v"]>("מנה");
  const [kcal, setKcal] = useState("");
  const [p, setP] = useState("");
  const [c, setC] = useState("");
  const [f, setF] = useState("");
  const [alc, setAlc] = useState("");
  const [showAlc, setShowAlc] = useState(false);
  const [save, setSave] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isMass = unit === "g" || unit === "ml";
  const macros = { calories: num(kcal), protein: num(p), carbs: num(c), fat: num(f), alcohol: showAlc ? num(alc) : 0 };
  const consistent = manualMacrosConsistent(macros);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const qty = num(amount);
    if (!name.trim()) return setError(L(lang, "חסר שם", "Name is required"));
    if (!(qty > 0)) return setError(L(lang, "הכמות צריכה להיות גדולה מאפס", "Amount must be above zero"));
    if (![macros.calories, macros.protein, macros.carbs, macros.fat, macros.alcohol].every((v) => Number.isFinite(v) && v >= 0)) return setError(L(lang, "ערכים לא תקינים", "Invalid values"));
    if (macros.calories <= 0) return setError(L(lang, "חסרות קלוריות", "Calories are required"));
    if (!consistent) return setError(L(lang, "הקלוריות לא מתאימות לחלבון, לפחמימות, לשומן ולאלכוהול. בדקו את המספרים, או השאירו רק קלוריות.", "Calories don't match the macros and alcohol. Check the numbers, or enter calories only."));
    const item: QuickAddItem = {
      foodId: null,
      name: name.trim(),
      grams: qty,
      unit: unit === "ml" ? "ml" : "g",
      ...(isMass ? {} : { unitLabel: unit, unitCount: qty }),
      // Values the user typed from a label count as reported, not as an estimate.
      estimated: false,
      manual: { calories: macros.calories, protein: macros.protein, carbs: macros.carbs, fat: macros.fat, ...(macros.alcohol ? { alcohol: macros.alcohol } : {}) },
    };
    const ok = await onAdd(item, save && isMass && !macros.alcohol);
    if (ok) {
      setName("");
      setKcal("");
      setP("");
      setC("");
      setF("");
      setAlc("");
      setSave(false);
    }
  }

  const field = "h-12 w-full rounded-[14px] border border-line bg-paper px-3";
  return (
    <form onSubmit={submit} className="space-y-3" data-testid="quick-add">
      <p className="text-sm text-muted">{L(lang, "רישום חד-פעמי ישירות ליומן, בלי ליצור מזון במאגר.", "A one-off entry straight into the diary, without creating a food.")}</p>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">{L(lang, "מה אכלת?", "What did you eat?")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={field} placeholder={L(lang, "לדוגמה: סופגנייה", "e.g. doughnut")} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{L(lang, "כמות", "Amount")}</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${field} ltr`} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{L(lang, "יחידה", "Unit")}</span>
          <select value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)} className={field}>
            {UNITS.map((u) => (
              <option key={u.v} value={u.v}>
                {lang === "he" ? u.he : u.en}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted">{L(lang, "הערכים הם לכל הכמות שאכלת.", "Values are for the whole amount you ate.")}</p>
      <div className="grid grid-cols-2 gap-2">
        {[
          { l: L(lang, "קלוריות", "Calories"), v: kcal, s: setKcal },
          { l: L(lang, "חלבון (ג׳)", "Protein (g)"), v: p, s: setP },
          { l: L(lang, "פחמימות (ג׳)", "Carbs (g)"), v: c, s: setC },
          { l: L(lang, "שומן (ג׳)", "Fat (g)"), v: f, s: setF },
        ].map((x) => (
          <label key={x.l} className="block">
            <span className="mb-1 block text-sm font-medium">{x.l}</span>
            <input inputMode="decimal" value={x.v} onChange={(e) => x.s(e.target.value)} className={`${field} ltr`} />
          </label>
        ))}
      </div>
      {showAlc ? (
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{L(lang, "אלכוהול (ג׳)", "Alcohol (g)")}</span>
          <input inputMode="decimal" value={alc} onChange={(e) => setAlc(e.target.value)} className={`${field} ltr`} />
          <span className="mt-1 block text-xs text-muted">{L(lang, "7 קלוריות לגרם, ולא נספר כפחמימות. בירה של 330 מ\"ל מכילה כ-13 גרם אלכוהול.", "7 kcal per gram, not counted as carbs.")}</span>
        </label>
      ) : (
        <button type="button" onClick={() => setShowAlc(true)} className="text-sm text-coral-strong underline">
          {L(lang, "יש במשקה אלכוהול?", "Contains alcohol?")}
        </button>
      )}
      {macros.calories > 0 && (macros.protein || macros.carbs || macros.fat || macros.alcohol) ? (
        <p className={`text-xs ${consistent ? "text-muted" : "text-coral-strong"}`}>
          {L(lang, "לפי המאקרו: כ-", "From macros: about ")}
          <span className="ltr">{Math.round(energyFromMacros(macros))}</span> {L(lang, "קלוריות", "kcal")}
        </p>
      ) : null}
      {isMass && !macros.alcohol && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} className="h-5 w-5 accent-[rgb(var(--sage))]" />
          {L(lang, "לשמור גם כמזון במאגר שלי", "Also save as a food in my list")}
        </label>
      )}
      {error && <p className="rounded-[12px] bg-coral-soft p-2 text-sm" role="alert">{error}</p>}
      <Button type="submit" size="lg" className="w-full" disabled={busy}>
        {L(lang, "הוספה ליומן", "Add to diary")}
      </Button>
    </form>
  );
}
