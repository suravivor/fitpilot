"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { L, type Lang } from "@/lib/i18n-inline";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";

/** "Target for today": changes only today's calories; tomorrow the regular target applies again. */
export default function DayTargetControl({ lang, base, current }: { lang: Lang; base: number; current: number | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState(String(current ?? base));
  const [busy, setBusy] = useState(false);

  async function save(calories: number | null) {
    setBusy(true);
    const r = await fetch("/api/targets/day", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ calories }) });
    setBusy(false);
    if (!r.ok) return toast(L(lang, "לא נשמר. יעד יומי צריך להיות בין 800 ל-6,000 קלוריות.", "Not saved (800–6,000 kcal)."), "error");
    toast(calories == null ? L(lang, "חזרת ליעד הרגיל", "Back to your regular target") : L(lang, "היעד להיום עודכן. מחר חוזרים ליעד הרגיל.", "Today's target updated. Tomorrow it's back to normal."));
    setOpen(false);
    router.refresh();
  }

  return (
    <div className="mt-2 text-xs" data-testid="day-target">
      {current != null && !open && (
        <p className="text-muted">
          {L(lang, `יעד מיוחד להיום (היעד הרגיל: ${base}).`, `Special target for today (regular: ${base}).`)}{" "}
          <button className="font-medium text-coral-strong underline" onClick={() => save(null)} disabled={busy}>
            {L(lang, "חזרה ליעד הרגיל", "Use regular target")}
          </button>
        </p>
      )}
      {!open ? (
        <button className="mt-1 font-medium text-coral-strong underline" onClick={() => setOpen(true)}>
          {L(lang, "יעד להיום", "Target for today")}
        </button>
      ) : (
        <div className="mt-2 flex items-center gap-2">
          <input inputMode="numeric" value={val} onChange={(e) => setVal(e.target.value)} aria-label={L(lang, "קלוריות להיום", "Calories for today")} className="ltr h-10 w-28 rounded-[12px] border border-line bg-paper px-2 text-sm" />
          <Button size="sm" disabled={busy} onClick={() => save(Number(val))}>{L(lang, "שמירה להיום", "Save for today")}</Button>
          <button className="text-muted" onClick={() => setOpen(false)}>{L(lang, "ביטול", "Cancel")}</button>
        </div>
      )}
      <p className="mt-1 text-muted">{L(lang, "משנה רק את היום. היעד הקבוע נשאר כמו שהוא.", "Changes today only. Your regular target stays as it is.")}</p>
    </div>
  );
}
