"use client";
import { useState } from "react";
import { L, type Lang } from "@/lib/i18n-inline";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import type { FoodLite } from "./types";

/** Add a food once (values per 100 g, from the package label) and reuse it. */
export default function CreateFood({ lang, initialName, barcode, onCreated }: { lang: Lang; initialName: string; barcode?: string; onCreated: (f: FoodLite) => void }) {
  const [name, setName] = useState(initialName);
  const [v, setV] = useState({ kcal: "", p: "", c: "", f: "", serving: "" });
  const [busy, setBusy] = useState(false);
  const valid = name.trim().length >= 2 && v.kcal !== "" && v.p !== "" && v.c !== "" && v.f !== "";
  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/foods", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          caloriesPer100: Number(v.kcal),
          proteinPer100: Number(v.p),
          carbsPer100: Number(v.c),
          fatPer100: Number(v.f),
          servingG: v.serving ? Number(v.serving) : null,
          barcode: barcode ?? null,
        }),
      });
      if (res.status === 422) return toast(L(lang, "הערכים לא מסתדרים (קלוריות מול מאקרו). בדוק את התווית.", "Values don't add up (calories vs macros). Check the label."), "error");
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { food: FoodLite };
      toast(L(lang, "המזון נשמר", "Food saved"));
      onCreated(data.food);
    } catch {
      toast(L(lang, "לא נשמר. נסה שוב.", "Not saved. Try again."), "error");
    } finally {
      setBusy(false);
    }
  }
  const field = (k: keyof typeof v, label: string) => (
    <label className="block">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      <input type="number" inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className="h-12 w-full rounded-[14px] border border-line bg-surface px-3" />
    </label>
  );
  return (
    <div>
      {barcode && <p className="mb-2 text-xs text-muted ltr">#{barcode}</p>}
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder={L(lang, "שם המוצר", "Product name")} className="h-12 w-full rounded-[14px] border border-line bg-surface px-3" />
      <p className="mb-2 mt-4 text-sm font-medium">{L(lang, "ערכים ל-100 גרם (מהתווית)", "Values per 100 g (from the label)")}</p>
      <div className="grid grid-cols-2 gap-2">
        {field("kcal", L(lang, "קלוריות", "Calories"))}
        {field("p", L(lang, "חלבון (ג׳)", "Protein (g)"))}
        {field("c", L(lang, "פחמימות (ג׳)", "Carbs (g)"))}
        {field("f", L(lang, "שומן (ג׳)", "Fat (g)"))}
      </div>
      <div className="mt-2">{field("serving", L(lang, "גודל מנה בגרם (לא חובה)", "Serving size in g (optional)"))}</div>
      <Button size="lg" className="mt-4 w-full" disabled={!valid || busy} onClick={save}>
        {L(lang, "שמירה", "Save")}
      </Button>
    </div>
  );
}
