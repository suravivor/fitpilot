"use client";
// Edit one diary entry: name, amount, values and meal (task 3.3). The date never changes.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { L, type Lang } from "@/lib/i18n-inline";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import { SLOT_LABEL, type Slot } from "./types";

export interface EditableItem {
  id: string;
  food_item_id: string | null;
  food_name: string;
  quantity: number;
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  alcohol_g?: number | null;
}

const num = (s: string) => Number(String(s).replace(",", "."));

export default function EntryEditor({ lang, item, slot, onDone }: { lang: Lang; item: EditableItem; slot: Slot; onDone: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(item.food_name);
  const [grams, setGrams] = useState(String(Math.round(item.quantity)));
  const [kcal, setKcal] = useState(String(Math.round(item.calories_kcal)));
  const [p, setP] = useState(String(item.protein_g));
  const [c, setC] = useState(String(item.carbs_g));
  const [f, setF] = useState(String(item.fat_g));
  const [mealSlot, setMealSlot] = useState<Slot>(slot);
  const [busy, setBusy] = useState(false);
  // Values of a database food follow from the amount; typed-in items can be edited directly.
  const manual = !item.food_item_id;

  async function save() {
    const changes: Record<string, unknown> = {};
    if (name.trim() && name.trim() !== item.food_name) changes.name = name.trim();
    if (num(grams) > 0 && num(grams) !== Math.round(item.quantity)) changes.grams = num(grams);
    if (manual) {
      if (num(kcal) !== Math.round(item.calories_kcal)) changes.calories = num(kcal);
      if (num(p) !== item.protein_g) changes.protein = num(p);
      if (num(c) !== item.carbs_g) changes.carbs = num(c);
      if (num(f) !== item.fat_g) changes.fat = num(f);
    }
    if (mealSlot !== slot) changes.mealSlot = mealSlot;
    if (!Object.keys(changes).length) return onDone();
    setBusy(true);
    const r = await fetch(`/api/meal-items/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(changes) });
    const d = (await r.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!r.ok)
      return toast(
        d.error === "INCONSISTENT_MACROS" ? L(lang, "הקלוריות לא מתאימות לחלבון, לפחמימות ולשומן", "Calories don't match the macros") : L(lang, "לא נשמר", "Not saved"),
        "error"
      );
    toast(L(lang, "הרישום עודכן", "Entry updated"));
    onDone();
    router.refresh();
  }

  const field = "h-11 w-full rounded-[12px] border border-line bg-paper px-3";
  return (
    <div className="space-y-3" data-testid="entry-editor">
      <label className="block">
        <span className="mb-1 block text-sm font-medium">{L(lang, "שם", "Name")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={field} />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">{L(lang, "כמות (גרם)", "Amount (g)")}</span>
        <input inputMode="decimal" value={grams} onChange={(e) => setGrams(e.target.value)} className={`${field} ltr`} />
        {!manual && <span className="mt-1 block text-xs text-muted">{L(lang, "הערכים יחושבו מחדש לפי מאגר המזון.", "Values are recalculated from the food database.")}</span>}
      </label>
      {manual && (
        <div className="grid grid-cols-2 gap-2">
          {[
            { l: L(lang, "קלוריות", "Calories"), v: kcal, s: setKcal },
            { l: L(lang, "חלבון", "Protein"), v: p, s: setP },
            { l: L(lang, "פחמימות", "Carbs"), v: c, s: setC },
            { l: L(lang, "שומן", "Fat"), v: f, s: setF },
          ].map((x) => (
            <label key={x.l} className="block">
              <span className="mb-1 block text-sm font-medium">{x.l}</span>
              <input inputMode="decimal" value={x.v} onChange={(e) => x.s(e.target.value)} className={`${field} ltr`} />
            </label>
          ))}
        </div>
      )}
      <div>
        <span className="mb-1 block text-sm font-medium">{L(lang, "ארוחה", "Meal")}</span>
        <div className="grid grid-cols-4 gap-1.5">
          {(["breakfast", "lunch", "snack", "dinner"] as Slot[]).map((s) => (
            <button key={s} onClick={() => setMealSlot(s)} aria-pressed={mealSlot === s} className={`h-10 rounded-[12px] border text-sm ${mealSlot === s ? "border-ink bg-ink text-paper" : "border-line"}`}>
              {SLOT_LABEL[s][lang]}
            </button>
          ))}
        </div>
      </div>
      <Button className="w-full" disabled={busy} onClick={save}>{L(lang, "שמירת השינויים", "Save changes")}</Button>
    </div>
  );
}
