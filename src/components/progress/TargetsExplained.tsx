"use client";
// "My target — and why": the phase the user chose, the expenditure range, the pace, the limits the engine works
// within, the next step, and EVERY past change of the target with the reason. Nothing here changes the calorie
// target by itself: a phase changes the pace; the target changes only through the weekly check-in, after approval.
import { useEffect, useState } from "react";
import { toast } from "../ui/Toast";

type Phase = "cut" | "maintain" | "bulk" | "diet_break";
type Macro = { calories: number; protein: number; carbs: number; fat: number };
type Explain = {
  phase: { phase: Phase; source: "chosen" | "from_goal"; endsAt: string | null; resumePhase: Phase | null };
  current: Macro | null;
  expenditure: { estimate: number | null; method: string };
  expenditureRange: { low: number; high: number } | null;
  targetRateKgPerWeek: number;
  rateKgPerWeek: number | null;
  quality: string;
  qualityNotes: string[];
  bounds: { floor: number | null; maxWeeklyChangeKcal: number; maxLossPctPerWeek: number };
  nextStep: { proposal: Macro | null; reason: string; expected: string | null };
  changes: Array<{ id: string; kind: string; from: Macro | null; to: Macro; reason: string; at: string }>;
};

export const PHASE_UI: Record<Phase, { label: string; what: string }> = {
  cut: { label: "חיטוב", what: "גירעון מתון: ירידה של עד 1% ממשקל הגוף בשבוע." },
  maintain: { label: "שמירה", what: "אכילה בגובה ההוצאה, כדי לשמור על המשקל." },
  bulk: { label: "מסה", what: "עודף קטן לבניית שריר: עלייה של כ-0.25% ממשקל הגוף בשבוע." },
  diet_break: { label: "הפסקת דיאטה", what: "תקופה קצרה באכילה בגובה ההוצאה, ואז חזרה לשלב הקודם." },
};
export const KIND_UI: Record<string, string> = { onboarding: "יעד התחלתי", weekly_approved: "אישרת בבדיקה השבועית", user_edit: "שינית בעצמך", other: "עדכון" };
const METHOD_UI: Record<string, string> = { formula: "לפי נוסחה בלבד", data: "לפי הנתונים שלך", blend: "שילוב של הנתונים שלך ונוסחה", none: "" };
const sign = (n: number) => `${n > 0 ? "+" : ""}${n}`;
const plusDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

export default function TargetsExplained({ initial }: { initial?: Explain | null }) {
  const [d, setD] = useState<Explain | null>(initial ?? null);
  const [busy, setBusy] = useState(false);
  const [breakEnd, setBreakEnd] = useState(plusDays(14));
  const load = () => fetch("/api/targets/explain", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((x) => x && setD(x as Explain)).catch(() => {});
  useEffect(() => {
    if (!initial) load();
  }, [initial]);

  async function choose(phase: Phase) {
    setBusy(true);
    const r = await fetch("/api/targets/phase", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(phase === "diet_break" ? { phase, endsAt: breakEnd } : { phase }) });
    setBusy(false);
    if (!r.ok) return toast(phase === "diet_break" ? "הפסקת דיאטה צריכה תאריך סיום בין 7 ל-28 ימים מהיום." : "השינוי לא נשמר. נסו שוב.", "error");
    toast(`השלב עודכן: ${PHASE_UI[phase].label}. היעד עצמו יתעדכן רק בבדיקה השבועית, באישורך.`);
    load();
  }

  if (!d) return null;
  const cur = d.phase.phase;
  return (
    <section className="mt-7 space-y-3" aria-label="היעד שלי ולמה" data-testid="targets-explained">
      <h2 className="px-1 text-[17px] font-bold">היעד שלי — ולמה</h2>
      <div className="space-y-3 rounded-card bg-surface p-4 shadow-lift">
        {d.current && (
          <p className="text-sm" data-testid="target-now">
            היעד עכשיו: <b className="tabular-nums">{d.current.calories}</b> קלוריות · חלבון {d.current.protein} ג׳
          </p>
        )}
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold">שלב</legend>
          <div className="grid grid-cols-4 gap-2" role="radiogroup">
            {(Object.keys(PHASE_UI) as Phase[]).map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={cur === p}
                disabled={busy || (cur === p && p !== "diet_break")}
                onClick={() => choose(p)}
                className={`min-h-12 rounded-[14px] px-1 text-sm font-semibold transition active:scale-[.97] touch-manipulation ${cur === p ? "bg-coral-strong text-on-coral" : "border border-line bg-paper"}`}
                data-testid={`phase-${p}`}
              >
                {PHASE_UI[p].label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted" data-testid="phase-what">
            {PHASE_UI[cur].what}
            {d.phase.source === "from_goal" ? " (נקבע לפי המטרה שלך; אפשר לבחור אחרת.)" : ""}
            {cur === "diet_break" && d.phase.endsAt ? ` עד ${d.phase.endsAt}, ואז חזרה ל${PHASE_UI[d.phase.resumePhase ?? "maintain"].label}.` : ""}
          </p>
          {cur !== "diet_break" && (
            <label className="mt-2 flex items-center gap-2 text-xs text-muted">
              סיום הפסקת דיאטה (אם תבחרו בה):
              <input type="date" value={breakEnd} min={plusDays(7)} max={plusDays(28)} onChange={(e) => setBreakEnd(e.target.value)} className="rounded-[10px] border border-line bg-paper px-2 py-1" />
            </label>
          )}
        </fieldset>
        <ul className="space-y-1 text-sm" data-testid="target-basis">
          {d.expenditureRange && (
            <li>
              הוצאה קלורית משוערת: <b className="tabular-nums">{d.expenditureRange.low}–{d.expenditureRange.high}</b> ביום ({METHOD_UI[d.expenditure.method] ?? ""})
            </li>
          )}
          <li>
            קצב יעד: {sign(d.targetRateKgPerWeek)} ק"ג בשבוע{d.rateKgPerWeek != null ? ` · בפועל: ${sign(d.rateKgPerWeek)} ק"ג בשבוע` : ""}
          </li>
        </ul>
        <div className="rounded-[14px] bg-paper p-3 text-xs" data-testid="target-bounds">
          <p className="font-semibold">הגבולות שהמאמן עובד בתוכם</p>
          <ul className="mt-1 list-disc space-y-0.5 ps-4">
            {d.bounds.floor ? <li>לא פחות מ-{d.bounds.floor} קלוריות ביום</li> : null}
            <li>שינוי של עד {d.bounds.maxWeeklyChangeKcal} קלוריות בשבוע</li>
            <li>ירידה של עד {d.bounds.maxLossPctPerWeek}% ממשקל הגוף בשבוע</li>
            <li>שום שינוי ביעד בלי האישור שלך</li>
          </ul>
        </div>
        <div className="text-sm" data-testid="target-next">
          <p className="font-semibold">מה הלאה</p>
          <p className="mt-0.5">{d.nextStep.reason}</p>
          {d.nextStep.expected && <p className="mt-0.5 text-muted">{d.nextStep.expected}</p>}
          {d.qualityNotes.length > 0 && <p className="mt-1 text-xs text-muted">{d.qualityNotes.join(" ")}</p>}
        </div>
      </div>
      {d.changes.length > 0 && (
        <div className="rounded-card bg-surface p-4 shadow-lift">
          <h3 className="mb-2 text-sm font-bold">למה היעד השתנה</h3>
          <ol className="divide-y divide-line" data-testid="target-changes">
            {d.changes.map((c) => (
              <li key={c.id} className="py-2.5 text-sm">
                <div className="flex justify-between gap-2 text-xs text-muted">
                  <span>{KIND_UI[c.kind] ?? "עדכון"}</span>
                  <span className="tabular-nums">{new Date(c.at).toLocaleDateString("he-IL")}</span>
                </div>
                <p className="mt-0.5 font-semibold tabular-nums">
                  {c.from ? `${c.from.calories} ← ` : ""}
                  {c.to.calories} קלוריות
                </p>
                <p className="mt-0.5">{c.reason}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
