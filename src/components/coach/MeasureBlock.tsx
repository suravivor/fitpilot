"use client";
// Life Coach quick entry: weight + waist on one screen, only what's missing,
// previous reading for comparison, and "later" / "skip" that are always respected.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { L, type Lang } from "@/lib/i18n-inline";
import { measureFeedback, type Reading } from "@/lib/coach/measure-feedback";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";

export interface MeasureData {
  mode: "baseline" | "weekly";
  needWeight: boolean;
  needWaist: boolean;
  weight: { last: Reading | null; previous: Reading | null };
  waist: { last: Reading | null; previous: Reading | null };
}

export default function MeasureBlock({ lang, d, onDone }: { lang: Lang; d: MeasureData; onDone: () => void }) {
  const router = useRouter();
  const [kg, setKg] = useState("");
  const [cm, setCm] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<ReturnType<typeof measureFeedback>[]>([]);

  const num = (v: string) => {
    const n = Number(v.replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  async function save() {
    const w = d.needWeight ? num(kg) : null;
    const c = d.needWaist ? num(cm) : null;
    if (w == null && c == null) return toast(L(lang, "לא הוזן ערך", "Nothing entered"), "error");
    setBusy(true);
    try {
      const out: ReturnType<typeof measureFeedback>[] = [];
      const today = new Date().toISOString().slice(0, 10);
      if (w != null) {
        const r = await fetch("/api/weight", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ valueKg: w }) });
        if (!r.ok) throw new Error();
        out.push(measureFeedback("weight", { value: w, date: today }, d.weight.last, lang));
      }
      if (c != null) {
        const r = await fetch("/api/measurements", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "waist", valueCm: c }) });
        if (!r.ok) throw new Error();
        out.push(measureFeedback("waist", { value: c, date: today }, d.waist.last, lang));
      }
      setFeedback(out);
      toast(L(lang, "נשמר", "Saved"));
      router.refresh();
    } catch {
      toast(L(lang, "לא נשמר. נסה שוב.", "Not saved. Try again."), "error");
    } finally {
      setBusy(false);
    }
  }

  async function answer(action: "later" | "skip") {
    setBusy(true);
    const r = await fetch("/api/coach/lifecoach", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    setBusy(false);
    if (!r.ok) return toast(L(lang, "לא נשמר", "Not saved"), "error");
    toast(action === "later" ? L(lang, "בסדר, אזכיר מאוחר יותר", "OK, I'll remind you later") : L(lang, "בסדר, דילגנו הפעם", "OK, skipped this time"));
    onDone();
    router.refresh();
  }

  if (feedback.length) {
    return (
      <section className="space-y-3 rounded-card bg-surface p-4 shadow-lift" data-testid="measure-feedback">
        {feedback.filter(Boolean).map((f, i) => (
          <dl key={i} className="space-y-1 text-[14.5px] leading-relaxed">
            <div><dt className="inline font-semibold">{L(lang, "נתון: ", "Data: ")}</dt><dd className="inline">{f!.data}</dd></div>
            <div><dt className="inline font-semibold">{L(lang, "משמעות: ", "Meaning: ")}</dt><dd className="inline">{f!.meaning}</dd></div>
            <div><dt className="inline font-semibold">{L(lang, "המלצה: ", "Recommendation: ")}</dt><dd className="inline">{f!.recommendation}</dd></div>
            <div><dt className="inline font-semibold">{L(lang, "למה: ", "Why: ")}</dt><dd className="inline">{f!.why}</dd></div>
          </dl>
        ))}
        <Button variant="secondary" onClick={onDone}>{L(lang, "המשך", "Continue")}</Button>
      </section>
    );
  }

  const field = (label: string, unit: string, value: string, set: (v: string) => void, prev: Reading | null, testId: string) => (
    <label className="block">
      <span className="mb-1.5 block font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <input inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} className="h-12 w-32 rounded-[14px] border border-line bg-paper px-3 text-center ltr num" data-testid={testId} />
        <span className="text-muted">{unit}</span>
      </div>
      {prev && <span className="mt-1 block text-xs text-muted">{L(lang, `מדידה קודמת: ${prev.value} ${unit} (${prev.date})`, `Previous: ${prev.value} ${unit} (${prev.date})`)}</span>}
    </label>
  );

  return (
    <section className="space-y-4 rounded-card bg-surface p-4 shadow-lift" data-testid="measure-block">
      <div>
        <h2 className="font-bold">{d.mode === "baseline" ? L(lang, "נקודת ההתחלה שלך", "Your starting point") : L(lang, "מדידות השבוע", "This week's measurements")}</h2>
        <p className="mt-1 text-sm text-muted">
          {d.mode === "baseline"
            ? L(lang, "מזה נמדוד את ההתקדמות. בבוקר, לפני אוכל. היקף מותניים: סרט מדידה סביב הטבור, בנשיפה רגילה.", "This is what we'll measure progress against. Morning, before eating. Waist: tape around the navel, normal exhale.")
            : L(lang, "רק מה שעוד לא נמדד השבוע.", "Only what hasn't been measured this week.")}
        </p>
      </div>
      {d.needWeight && field(L(lang, "משקל", "Weight"), L(lang, 'ק"ג', "kg"), kg, setKg, d.weight.last, "measure-weight")}
      {d.needWaist && field(L(lang, "היקף מותניים", "Waist"), L(lang, 'ס"מ', "cm"), cm, setCm, d.waist.last, "measure-waist")}
      <Button size="lg" className="w-full" disabled={busy} onClick={save} data-testid="measure-save">{L(lang, "שמירה", "Save")}</Button>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => answer("later")}>{L(lang, "אחר כך", "Later")}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => answer("skip")}>{d.mode === "baseline" ? L(lang, "דילוג כרגע", "Skip for now") : L(lang, "לא השבוע", "Not this week")}</Button>
      </div>
    </section>
  );
}
