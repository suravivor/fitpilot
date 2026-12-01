"use client";
import { useEffect, useState } from "react";
import { L, type Lang } from "@/lib/i18n-inline";
import { LineChart } from "../ui/Charts";
import { EmptyState } from "../ui/Misc";

interface H {
  date: string;
  e1rm: number;
  volume: number;
  topWeight: number;
}

export default function StrengthSection({ lang, exercises }: { lang: Lang; exercises: string[] }) {
  const [name, setName] = useState(exercises[0] ?? "");
  const [hist, setHist] = useState<H[] | null>(null);
  useEffect(() => {
    if (!name) return;
    setHist(null);
    fetch(`/api/exercises/history?name=${encodeURIComponent(name)}`)
      .then((r) => r.json() as Promise<{ history: H[] }>)
      .then((d: { history: H[] }) => setHist(d.history ?? []))
      .catch(() => setHist([]));
  }, [name]);
  const best = hist?.reduce((m, h) => Math.max(m, h.e1rm), 0) ?? 0;
  const first = hist?.[0];
  const last = hist?.[hist.length - 1];
  return (
    <section id="strength" className="mt-7" aria-label={L(lang, "כוח", "Strength")}>
      <h2 className="mb-2.5 px-1 text-[17px] font-bold">{L(lang, "התקדמות בכוח", "Strength progress")}</h2>
      {exercises.length === 0 ? (
        <EmptyState title={L(lang, "עוד אין נתוני אימון", "No training data yet")} body={L(lang, "אחרי כמה אימונים יופיעו כאן 1RM משוער ונפח לכל תרגיל.", "After a few workouts you'll see estimated 1RM and volume per exercise.")} mood="focus" />
      ) : (
        <div className="rounded-card bg-surface p-4 shadow-lift">
          <select value={name} onChange={(e) => setName(e.target.value)} className="h-11 w-full rounded-[12px] border border-line bg-surface px-3 font-medium" aria-label={L(lang, "בחירת תרגיל", "Choose exercise")}>
            {exercises.map((e) => (
              <option key={e}>{e}</option>
            ))}
          </select>
          {hist == null ? (
            <div className="mt-4 h-40 animate-pulse rounded-card bg-surface-2" />
          ) : hist.length < 2 ? (
            <p className="mt-4 text-sm text-muted">{L(lang, "צריך לפחות שני אימונים בתרגיל הזה כדי להציג גרף.", "Two sessions of this exercise are needed for a chart.")}</p>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div><div className="num ltr text-[28px]">{best}</div><div className="text-[11px] text-muted">{L(lang, "שיא 1RM משוער", "best est. 1RM")}</div></div>
                <div><div className="num ltr text-[28px]">{last?.topWeight}</div><div className="text-[11px] text-muted">{L(lang, "משקל עבודה אחרון", "last top set")}</div></div>
                <div><div className="num ltr text-[28px] text-sage">{first && last ? `${last.e1rm - first.e1rm >= 0 ? "+" : ""}${Math.round((last.e1rm - first.e1rm) * 10) / 10}` : "—"}</div><div className="text-[11px] text-muted">{L(lang, "שינוי מאז ההתחלה", "since start")}</div></div>
              </div>
              <div className="mt-3">
                <LineChart series={[{ points: hist.map((h) => ({ x: h.date, y: h.e1rm })), color: "rgb(var(--coral))", dots: true }]} yUnit="" />
              </div>
              <p className="mt-1 text-xs text-muted">{L(lang, "1RM משוער (נוסחת Epley) לפי הסט הטוב בכל אימון.", "Estimated 1RM (Epley) from the best set of each session.")}</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
