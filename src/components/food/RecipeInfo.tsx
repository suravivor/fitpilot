"use client";
// "What is this dish made of" — shown for Ministry of Health dishes that have a published recipe.
import { useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import type { RecipeView } from "@/lib/repo/foods";

export default function RecipeInfo({ foodId, lang }: { foodId: string; lang: Lang }) {
  const [state, setState] = useState<"idle" | "loading" | "none" | RecipeView>("idle");
  async function load() {
    if (state !== "idle") return setState(state === "none" ? "none" : "idle");
    setState("loading");
    try {
      const r = await fetch(`/api/foods/${encodeURIComponent(foodId)}/recipe`);
      setState(r.ok ? ((await r.json()) as { recipe: RecipeView }).recipe : "none");
    } catch {
      setState("none");
    }
  }
  const open = typeof state === "object";
  return (
    <div className="mt-3 text-sm" data-testid="recipe-info">
      <button type="button" onClick={load} aria-expanded={open} className="flex items-center gap-1 text-xs font-semibold text-sage">
        {state === "loading" ? <Loader2 size={14} className="animate-spin" /> : <ChevronDown size={14} className={open ? "rotate-180" : ""} />}
        {L(lang, "ממה זה עשוי (מתכון משרד הבריאות)", "What it's made of (Ministry of Health recipe)")}
      </button>
      {state === "none" && <p className="mt-1 text-xs text-muted">{L(lang, "אין מתכון מפורסם למאכל הזה.", "No published recipe for this dish.")}</p>}
      {open && (
        <ul className="mt-2 space-y-1 rounded-[12px] bg-surface-2 p-3 text-xs">
          {state.ingredients.map((i, k) => (
            <li key={k} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{i.name}</span>
              <span className="ltr shrink-0 tabular-nums text-muted">{i.grams != null ? `${Math.round(i.grams)} g` : i.share != null ? `${Math.round(i.share * 100)}%` : ""}</span>
            </li>
          ))}
          <li className="pt-1 text-[10px] text-muted">{L(lang, "מקור: מאגר צמרת, משרד הבריאות (data.gov.il). הערכים התזונתיים של המאכל הם הערכים המפורסמים שלו.", "Source: Tzameret, Israel Ministry of Health (data.gov.il).")}</li>
        </ul>
      )}
    </div>
  );
}
