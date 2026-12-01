"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Heart, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { L, newRequestId, type Lang } from "@/lib/i18n-inline";
import type { DiaryMeal } from "@/lib/repo/meals";
import { Sheet } from "../ui/Sheet";
import { Stepper } from "../ui/Stepper";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";

export default function DiaryMealCard({ lang, meal, isToday }: { lang: Lang; meal: DiaryMeal; isToday: boolean }) {
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [edit, setEdit] = useState(false);
  const [photoOk, setPhotoOk] = useState(!!meal.photo_id);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState(meal.items.map((i) => ({ ...i, grams: i.quantity })));
  const kcal = Math.round(meal.items.reduce((a, i) => a + i.calories_kcal, 0));
  const protein = Math.round(meal.items.reduce((a, i) => a + i.protein_g, 0));

  async function act(url: string, init: RequestInit, ok: string) {
    setBusy(true);
    try {
      const res = await fetch(url, { headers: { "content-type": "application/json" }, ...init });
      if (!res.ok) throw new Error();
      toast(ok);
      setMenu(false);
      setEdit(false);
      router.refresh();
    } catch {
      toast(L(lang, "הפעולה נכשלה. נסה שוב.", "That didn't work. Try again."), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="rounded-card bg-surface p-3.5 shadow-lift">
      <div className="flex gap-3">
        {photoOk && meal.photo_id && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/photos/${meal.photo_id}`} alt="" onError={() => setPhotoOk(false)} className="h-14 w-14 shrink-0 rounded-[12px] object-cover" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              {meal.name && <div className="truncate text-sm font-semibold">{meal.name}</div>}
              <div className="text-xs text-muted">
                <span className="ltr font-semibold text-ink">{kcal} kcal</span> · <span className="ltr text-protein">{protein}g</span> {L(lang, "חלבון", "protein")}
              </div>
            </div>
            <button onClick={() => setMenu(true)} aria-label={L(lang, "פעולות לארוחה", "Meal actions")} className="-me-1 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2">
              <MoreHorizontal size={20} />
            </button>
          </div>
          <ul className="mt-1.5 space-y-1">
            {meal.items.map((i) => (
              <li key={i.id} className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">
                  {i.food_name} <span className="text-xs text-muted ltr">{i.is_estimated ? "≈" : ""}{Math.round(i.quantity)}{i.unit}</span>
                </span>
                <span className="shrink-0 text-xs text-muted ltr">{Math.round(i.calories_kcal)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <Sheet open={menu} onClose={() => setMenu(false)} title={meal.name ?? L(lang, "ארוחה", "Meal")} closeLabel={L(lang, "סגירה", "Close")}>
        <div className="grid gap-2">
          <Button variant="secondary" onClick={() => { setMenu(false); setEdit(true); }} className="justify-start">
            <Pencil size={18} /> {L(lang, "עריכת כמויות", "Edit amounts")}
          </Button>
          {!isToday && (
            <Button variant="secondary" disabled={busy} className="justify-start" onClick={() => act("/api/meals/copy", { method: "POST", body: JSON.stringify({ clientRequestId: newRequestId(), mealId: meal.id }) }, L(lang, "הועתק להיום", "Copied to today"))}>
              <Copy size={18} /> {L(lang, "העתקה להיום", "Copy to today")}
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={busy}
            className="justify-start"
            onClick={() => act("/api/saved-meals", { method: "POST", body: JSON.stringify({ fromMealId: meal.id, name: meal.name ?? meal.items.map((i) => i.food_name).slice(0, 3).join(", ") }) }, L(lang, "נשמר במועדפים", "Saved to favourites"))}
          >
            <Heart size={18} /> {L(lang, "שמירה כארוחה מועדפת", "Save as favourite")}
          </Button>
          <Button variant="ghost" disabled={busy} className="justify-start text-bad" onClick={() => act(`/api/meals/${meal.id}`, { method: "DELETE" }, L(lang, "הארוחה נמחקה", "Meal deleted"))}>
            <Trash2 size={18} /> {L(lang, "מחיקת הארוחה", "Delete meal")}
          </Button>
        </div>
      </Sheet>

      <Sheet open={edit} onClose={() => setEdit(false)} title={L(lang, "עריכת ארוחה", "Edit meal")} closeLabel={L(lang, "סגירה", "Close")}>
        <ul className="space-y-4">
          {rows.map((r, idx) => (
            <li key={r.id}>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="font-medium">{r.food_name}</span>
                <button onClick={() => setRows((rs) => rs.filter((_, i) => i !== idx))} aria-label={L(lang, "הסרה", "Remove")} className="text-bad">
                  <Trash2 size={16} />
                </button>
              </div>
              <Stepper value={r.grams} onChange={(g) => setRows((rs) => rs.map((x, i) => (i === idx ? { ...x, grams: g } : x)))} step={10} min={1} unit={L(lang, "גרם", "g")} />
            </li>
          ))}
        </ul>
        <Button
          size="lg"
          className="mt-5 w-full"
          disabled={busy}
          onClick={() =>
            rows.length === 0
              ? act(`/api/meals/${meal.id}`, { method: "DELETE" }, L(lang, "הארוחה נמחקה", "Meal deleted"))
              : act(
                  `/api/meals/${meal.id}`,
                  {
                    method: "PATCH",
                    body: JSON.stringify({
                      items: rows.map((r) => {
                        const k = r.quantity > 0 ? r.grams / r.quantity : 1;
                        return r.food_item_id
                          ? { foodId: r.food_item_id, name: r.food_name, grams: r.grams, estimated: r.is_estimated === 1 }
                          : { foodId: null, name: r.food_name, grams: r.grams, manual: { calories: Math.round(r.calories_kcal * k), protein: +(r.protein_g * k).toFixed(1), carbs: +(r.carbs_g * k).toFixed(1), fat: +(r.fat_g * k).toFixed(1) } };
                      }),
                    }),
                  },
                  L(lang, "הארוחה עודכנה", "Meal updated")
                )
          }
        >
          {L(lang, "שמירת שינויים", "Save changes")}
        </Button>
      </Sheet>
    </article>
  );
}
