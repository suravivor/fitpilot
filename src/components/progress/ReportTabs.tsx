"use client";
import { useState } from "react";
import { L, type Lang } from "@/lib/i18n-inline";
import type { Report } from "@/lib/coach/report";
import { Segmented } from "../ui/Segmented";

export default function ReportTabs({ lang, week, month }: { lang: Lang; week: Report; month: Report }) {
  const [p, setP] = useState<"week" | "month">("week");
  const r = p === "week" ? week : month;
  return (
    <div className="rounded-card bg-surface p-4 shadow-lift">
      <Segmented size="sm" value={p} onChange={setP} options={[{ value: "week", label: L(lang, "שבוע אחרון", "Last week") }, { value: "month", label: L(lang, "30 ימים", "30 days") }]} />
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-[14px] bg-surface-2 py-2.5">
          <div className="num ltr text-[28px]">{r.loggedDays}<span className="text-base text-muted">/{r.days}</span></div>
          <div className="text-[11px] text-muted">{L(lang, "ימי תיעוד", "logged days")}</div>
        </div>
        <div className="rounded-[14px] bg-surface-2 py-2.5">
          <div className="num ltr text-[28px] text-protein">{r.avgProtein ?? "—"}</div>
          <div className="text-[11px] text-muted">{L(lang, "חלבון ממוצע", "avg protein")}</div>
        </div>
        <div className="rounded-[14px] bg-surface-2 py-2.5">
          <div className="num ltr text-[28px] text-sage">{r.workouts}</div>
          <div className="text-[11px] text-muted">{L(lang, "אימונים", "workouts")}</div>
        </div>
      </div>
      <ul className="mt-4 space-y-2 text-[14.5px] leading-relaxed">
        {r.conclusions.map((c, i) => (
          <li key={i} className="flex gap-2">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-coral" />
            <span>{c}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
