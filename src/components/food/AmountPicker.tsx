"use client";
import { useMemo, useState } from "react";
import { macrosFor } from "@/lib/food/calc";
import { L, type Lang } from "@/lib/i18n-inline";
import { Stepper } from "../ui/Stepper";
import { Chip } from "../ui/Segmented";
import { Button } from "../ui/Button";
import { SLOT_LABEL, sourceLabel, type FoodLite, type Slot } from "./types";

/** Choose an amount for one food; values are computed live (same math as the server). */
export default function AmountPicker({
  lang,
  food,
  initialGrams,
  slot,
  onSlot,
  onConfirm,
  confirmLabel,
  busy,
}: {
  lang: Lang;
  food: FoodLite;
  initialGrams?: number;
  slot?: Slot;
  onSlot?: (s: Slot) => void;
  onConfirm: (grams: number) => void;
  confirmLabel: string;
  busy?: boolean;
}) {
  const [grams, setGrams] = useState(initialGrams ?? food.serving_g ?? 100);
  const m = useMemo(() => macrosFor(food, grams), [food, grams]);
  return (
    <div>
      <p className="text-xs text-muted">{sourceLabel(food.source, lang)}</p>
      {food.serving_g ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {[0.5, 1, 2].map((k) => (
            <Chip key={k} active={Math.abs(grams - food.serving_g! * k) < 0.5} onClick={() => setGrams(Math.round(food.serving_g! * k))}>
              {k === 0.5 ? L(lang, "חצי", "½") : k} {food.serving_label ?? L(lang, "מנה", "serving")}
            </Chip>
          ))}
        </div>
      ) : null}
      <div className="mt-3">
        <Stepper value={grams} onChange={setGrams} step={grams >= 100 ? 10 : 5} min={1} max={3000} unit={L(lang, "גרם", "g")} size="lg" label={L(lang, "כמות", "Amount")} />
      </div>
      <div className="mt-4 grid grid-cols-4 gap-2 text-center">
        {[
          { v: m.calories, l: L(lang, "קלוריות", "kcal"), c: "text-coral-strong" },
          { v: m.protein, l: L(lang, "חלבון", "protein"), c: "text-protein" },
          { v: m.carbs, l: L(lang, "פחמימות", "carbs"), c: "text-carbs" },
          { v: m.fat, l: L(lang, "שומן", "fat"), c: "text-fat" },
        ].map((x) => (
          <div key={x.l} className="rounded-[14px] bg-surface-2 py-2.5">
            <div className={`num ltr text-[28px] ${x.c}`}>{Math.round(x.v)}</div>
            <div className="text-[11px] text-muted">{x.l}</div>
          </div>
        ))}
      </div>
      {slot && onSlot && (
        <div className="mt-4 flex gap-2 overflow-x-auto no-scrollbar">
          {(Object.keys(SLOT_LABEL) as Slot[]).map((s) => (
            <Chip key={s} active={slot === s} onClick={() => onSlot(s)}>
              {SLOT_LABEL[s][lang]}
            </Chip>
          ))}
        </div>
      )}
      <Button size="lg" className="mt-5 w-full" disabled={busy || grams <= 0} onClick={() => onConfirm(grams)}>
        {confirmLabel}
      </Button>
    </div>
  );
}
