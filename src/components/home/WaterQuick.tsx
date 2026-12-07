"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Droplet, Minus, Plus } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { toast } from "../ui/Toast";

export interface WaterExtras {
  /** Where the goal comes from — shown so a number never looks like a medical prescription. */
  goalNote: string;
  weekAvgMl: number | null;
  drinks: { count: number; kcal: number; sugarG: number | null; sugarUnknown: number };
}

export default function WaterQuick({ lang, water, goal, extras }: { lang: Lang; water: number; goal: number; extras?: WaterExtras }) {
  const router = useRouter();
  const [ml, setMl] = useState(water);
  const [, start] = useTransition();
  async function add(delta: number) {
    const next = Math.max(0, ml + delta);
    setMl(next);
    const res = await fetch("/api/habits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ addWaterMl: delta }) });
    if (!res.ok) {
      setMl(ml);
      toast(L(lang, "לא נשמר — נסה שוב", "Not saved — try again"), "error");
      return;
    }
    start(() => router.refresh());
  }
  const glasses = goal > 0 ? Math.round(goal / 250) : 0;
  const filled = Math.min(glasses, Math.round(ml / 250));
  return (
    <div id="water" className="mt-3 rounded-card bg-surface px-4 py-3 shadow-lift">
      <div className="flex items-center gap-3">
      <Droplet size={20} className="shrink-0 text-fat" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">
          {L(lang, "מים", "Water")} <span className="text-muted ltr">{(ml / 1000).toFixed(2).replace(/0$/, "")}{goal > 0 ? ` / ${(goal / 1000).toFixed(1)}` : ""} L</span>
        </div>
        <div className="mt-1.5 flex gap-1" dir="ltr" aria-hidden="true">
          {Array.from({ length: glasses }).map((_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-pill ${i < filled ? "bg-fat" : "bg-fat-soft"}`} />
          ))}
        </div>
      </div>
      <button onClick={() => add(-250)} disabled={ml <= 0} aria-label={L(lang, "הורד כוס", "Remove a glass")} className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 disabled:opacity-40">
        <Minus size={18} />
      </button>
      <button onClick={() => add(250)} aria-label={L(lang, "הוסף כוס מים", "Add a glass")} className="grid h-10 w-10 place-items-center rounded-full bg-fat text-white">
        <Plus size={18} />
      </button>
      </div>
      {extras && (
        <div className="mt-2 border-t border-line pt-2 text-xs text-muted" data-testid="water-extras">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => add(500)} className="rounded-pill bg-surface-2 px-2.5 py-1 font-medium text-ink">{L(lang, "+ בקבוק 500 מ\"ל", "+ 500 ml bottle")}</button>
            <button onClick={() => add(750)} className="rounded-pill bg-surface-2 px-2.5 py-1 font-medium text-ink">{L(lang, "+ בקבוק 750 מ\"ל", "+ 750 ml bottle")}</button>
            <a href="/log" className="rounded-pill bg-surface-2 px-2.5 py-1 font-medium text-ink">{L(lang, "מיץ / משקה מתוק ←", "Juice / sweet drink →")}</a>
          </div>
          <p className="mt-1.5">
            {extras.goalNote}
            {extras.weekAvgMl != null && <> · {L(lang, "ממוצע השבוע", "This week's average")} <span className="ltr">{(extras.weekAvgMl / 1000).toFixed(1)} L</span></>}
          </p>
          {extras.drinks.count > 0 && (
            <p className="mt-1">
              {L(lang, "משקאות ממותקים היום (לא נספרים כמים):", "Sweet drinks today (not counted as water):")} <span className="ltr">{extras.drinks.kcal} kcal</span>
              {extras.drinks.sugarG != null && <> · <span className="ltr">{extras.drinks.sugarG} g</span> {L(lang, "סוכר", "sugar")}</>}
              {extras.drinks.sugarUnknown > 0 && <> · {L(lang, "סוכר לא ידוע בחלק מהמשקאות", "sugar unknown for some drinks")}</>}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
