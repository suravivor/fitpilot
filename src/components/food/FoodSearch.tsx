"use client";
import { useEffect, useRef, useState } from "react";
import { Clock, Loader2, Plus, Search } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import type { FoodLite } from "./types";
import { RELIABILITY_LABEL, reliabilityOf } from "@/lib/food/match";

interface Recent {
  food_name: string;
  food_item_id: string | null;
  quantity: number;
  calories_kcal: number;
  protein_g: number;
}

/** Search the food database; empty query shows recently eaten foods. */
export default function FoodSearch({
  lang,
  onPick,
  onPickRecent,
  onCreate,
  initialQuery = "",
  priority,
  autoFocus = true,
}: {
  lang: Lang;
  onPick: (f: FoodLite) => void;
  onPickRecent?: (r: Recent) => void;
  onCreate?: (name: string) => void;
  initialQuery?: string;
  priority?: Array<{ foodId: string; name: string }>;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState(initialQuery);
  const [results, setResults] = useState<FoodLite[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const id = ++seq.current;
    const handle = setTimeout(async () => {
      setLoading(true);
      setError(false);
      try {
        const res = await fetch(`/api/foods?q=${encodeURIComponent(q.trim())}`);
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { results: FoodLite[]; recent?: Recent[] };
        if (id !== seq.current) return;
        setResults(data.results ?? []);
        if (data.recent) setRecent(data.recent);
      } catch {
        if (id === seq.current) setError(true);
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, q.trim().length >= 2 ? 220 : 0);
    return () => clearTimeout(handle);
  }, [q]);

  const showRecent = q.trim().length < 2;
  return (
    <div>
      <label className="flex h-12 items-center gap-2 rounded-[14px] border border-line bg-surface px-3">
        <Search size={18} className="text-muted" />
        <input
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={L(lang, "חיפוש: קוטג׳, פיתה, חזה עוף…", "Search: cottage cheese, pita, chicken…")}
          className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted/70"
          enterKeyHint="search"
        />
        {loading && <Loader2 size={18} className="animate-spin text-muted" />}
      </label>

      {priority && priority.length > 0 && showRecent && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-medium text-muted">{L(lang, "התאמות אפשריות", "Possible matches")}</p>
          <div className="flex flex-wrap gap-2">
            {priority.map((p) => (
              <button key={p.foodId} onClick={() => setQ(p.name)} className="h-9 rounded-pill border border-line bg-surface px-3 text-sm">
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <p className="mt-4 text-sm text-bad">{L(lang, "החיפוש לא הצליח. בדוק את החיבור ונסה שוב.", "Search failed. Check your connection and try again.")}</p>}

      {showRecent ? (
        recent.length > 0 && onPickRecent ? (
          <div className="mt-4">
            <p className="mb-1 text-xs font-medium text-muted">{L(lang, "אכלת לאחרונה", "Recently eaten")}</p>
            <ul>
              {recent.map((r, i) => (
                <li key={i}>
                  <button onClick={() => onPickRecent(r)} className="flex w-full items-center gap-3 border-b border-line py-3 text-start last:border-0">
                    <Clock size={16} className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate font-medium">{r.food_name}</span>
                    <span className="shrink-0 text-xs text-muted ltr">
                      {Math.round(r.quantity)}g · {Math.round(r.calories_kcal)} kcal
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null
      ) : (
        <>
        <ul className="mt-2">
          {results.map((f) => (
            <li key={f.id}>
              <button onClick={() => onPick(f)} className="flex w-full items-center gap-3 border-b border-line py-3 text-start last:border-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{f.name}</span>
                  <span className="text-xs text-muted">
                    <span className="ltr">{Math.round(f.calories_per_100)} kcal · {f.protein_per_100}g</span> {L(lang, "חלבון ל-100 גרם", "protein / 100 g")}
                    <span className="ms-1" data-testid="food-reliability">· {RELIABILITY_LABEL[reliabilityOf(f)][lang === "he" ? "he" : "en"]}</span>
                  </span>
                </span>
                <Plus size={18} className="shrink-0 text-coral-strong" />
              </button>
            </li>
          ))}
          {!loading && results.length === 0 && (
            <li className="py-6 text-center text-sm text-muted">{L(lang, "לא נמצא במאגר.", "Not found in the database.")}</li>
          )}
          {onCreate && (
            <li>
              <button onClick={() => onCreate(q.trim())} className="mt-2 flex w-full items-center justify-center gap-2 rounded-[14px] bg-surface-2 py-3 text-sm font-medium">
                <Plus size={16} />
                {L(lang, `יצירת מזון חדש: "${q.trim()}"`, `Create new food: "${q.trim()}"`)}
              </button>
            </li>
          )}
        </ul>
        {results.some((f) => f.source === "MOH" || f.source === "USDA") && (
          <p className="mt-2 text-[11px] leading-snug text-muted" data-testid="food-attribution">
            {results.some((f) => f.source === "MOH") && L(lang, "מקור: משרד הבריאות, מאגר המזון הלאומי (צמרת), data.gov.il. ", "Source: Israeli Ministry of Health, national nutrient database (Tzameret), data.gov.il. ")}
            {results.some((f) => f.source === "USDA") && L(lang, "מקור: USDA FoodData Central (SR Legacy).", "Source: USDA FoodData Central (SR Legacy).")}
          </p>
        )}
        </>
      )}
    </div>
  );
}
