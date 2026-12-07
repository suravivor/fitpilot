"use client";
// Task 6.5: a two-tap readiness check-in (sleep, energy). Optional, skippable, never changes the plan.
// It only feeds the readiness estimate, and the screen says exactly how.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { L, type Lang } from "@/lib/i18n-inline";
import { toast } from "../ui/Toast";

const SLEEP = [
  { v: 5.5, he: "פחות מ-6 שעות", en: "Under 6 h" },
  { v: 6.5, he: "6–7 שעות", en: "6–7 h" },
  { v: 7.5, he: "7 שעות ומעלה", en: "7 h or more" },
];
const ENERGY = [
  { v: 1, he: "עייף מאוד", en: "Exhausted" },
  { v: 2, he: "עייף", en: "Tired" },
  { v: 3, he: "רגיל", en: "Normal" },
  { v: 4, he: "טוב", en: "Good" },
  { v: 5, he: "מלא אנרגיה", en: "Energised" },
];

export default function ReadinessCheckin({ lang, sleepHours, energy }: { lang: Lang; sleepHours: number | null; energy: number | null }) {
  const router = useRouter();
  const [sleep, setSleep] = useState<number | null>(sleepHours);
  const [en, setEn] = useState<number | null>(energy);
  const [hidden, setHidden] = useState(false);

  async function save(patch: { sleepHours?: number; energy?: number }) {
    const r = await fetch("/api/habits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
    if (!r.ok) return toast(L(lang, "לא נשמר", "Not saved"), "error");
    router.refresh();
  }

  if (hidden) return null;
  const chip = (on: boolean) => `h-9 rounded-pill border px-3 text-xs font-medium ${on ? "border-ink bg-ink text-paper" : "border-line bg-surface"}`;
  return (
    <div className="mt-4 rounded-[14px] bg-surface-2 p-3" data-testid="readiness-checkin">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{L(lang, "איך הגוף היום?", "How's your body today?")}</span>
        <button className="text-xs text-muted underline" onClick={() => setHidden(true)}>{L(lang, "דילוג", "Skip")}</button>
      </div>
      <div className="mt-2 text-xs text-muted">{L(lang, "שינה בלילה", "Sleep last night")}</div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {SLEEP.map((x) => (
          <button key={x.v} className={chip(sleep === x.v)} aria-pressed={sleep === x.v} onClick={() => { setSleep(x.v); save({ sleepHours: x.v }); }}>
            {lang === "he" ? x.he : x.en}
          </button>
        ))}
      </div>
      <div className="mt-2 text-xs text-muted">{L(lang, "אנרגיה", "Energy")}</div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {ENERGY.map((x) => (
          <button key={x.v} className={chip(en === x.v)} aria-pressed={en === x.v} onClick={() => { setEn(x.v); save({ energy: x.v }); }}>
            {lang === "he" ? x.he : x.en}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        {L(
          lang,
          "איך זה משפיע: שינה של פחות מ-6 שעות מורידה 10 נקודות מהמוכנות, 6–7 שעות מורידות 4. כל דרגת אנרגיה מעל או מתחת ל'רגיל' מוסיפה או מורידה 5. זו הערכה בלבד, והתוכנית לא משתנה.",
          "How it counts: under 6 h sleep −10 points, 6–7 h −4. Each energy step above/below 'normal' ±5. An estimate only; your plan doesn't change."
        )}
      </p>
    </div>
  );
}
