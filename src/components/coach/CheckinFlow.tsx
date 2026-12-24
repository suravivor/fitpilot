"use client";
import { useEffect, useState } from "react";
import SafetyCard, { type SafetyResponse } from "./SafetyCard";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, Minus } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import type { CheckinAnalysis } from "@/lib/coach/adaptive";
import { Button } from "../ui/Button";
import { Pilot } from "../ui/Pilot";
import { Skeleton } from "../ui/Misc";
import { toast } from "../ui/Toast";
import MeasureBlock, { type MeasureData } from "./MeasureBlock";
import type { LifeCoachState } from "@/lib/coach/lifecoach";

interface Pending {
  id: string;
  body: string;
  action: { calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number } | null;
}

function Scale({ label, value, onChange, low, high }: { label: string; value: number | null; onChange: (v: number) => void; low: string; high: string }) {
  return (
    <div>
      <div className="mb-1.5 font-medium">{label}</div>
      <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} role="radio" aria-checked={value === n} onClick={() => onChange(n)} className={`h-11 rounded-[12px] font-semibold ${value === n ? "bg-ink text-paper" : "bg-surface-2"}`}>
            {n}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted">
        <span>{low}</span>
        <span>{high}</span>
      </div>
    </div>
  );
}

export default function CheckinFlow({ lang }: { lang: Lang }) {
  const router = useRouter();
  const [data, setData] = useState<{ analysis: CheckinAnalysis; checkin: unknown; pending: Pending | null; lifeCoach?: LifeCoachState | null; measurements?: { weight: MeasureData["weight"]; waist: MeasureData["waist"] }; hold?: { level: number; responses: SafetyResponse[] } | null } | null>(null);
  const [safety, setSafety] = useState<{ level: number; responses: SafetyResponse[]; hideNumbers: boolean } | null>(null);
  const [rich, setRich] = useState<{ sleepHours: number | null; shortNights: number | null; painOn: boolean; painArea: string; painDays: "1-2" | "3+"; painWorse: boolean; flags: string[] }>({ sleepHours: null, shortNights: null, painOn: false, painArea: "", painDays: "1-2", painWorse: false, flags: [] });
  const [measureClosed, setMeasureClosed] = useState(false);
  const [answers, setAnswers] = useState<{ energy: number | null; hunger: number | null; sleep: number | null; stress: number | null; readiness: number | null; note: string; workoutsNextWeek: number | null }>({ energy: null, hunger: null, sleep: null, stress: null, readiness: null, note: "", workoutsNextWeek: null });
  const [busy, setBusy] = useState(false);
  const [resolved, setResolved] = useState<"APPROVED" | "REJECTED" | null>(null);

  async function load() {
    const res = await fetch("/api/coach/checkin");
    if (res.ok) setData(await res.json());
  }
  useEffect(() => {
    load();
  }, []);

  if (!data) return <div className="space-y-3"><Skeleton className="h-40" /><Skeleton className="h-64" /></div>;
  const a = data.analysis;
  const paceText =
    a.pace === "on_track" ? L(lang, "הקצב מתאים למטרה", "On pace for your goal") : a.pace === "too_fast" ? L(lang, "מהר מהמתוכנן", "Faster than planned") : a.pace === "too_slow" ? L(lang, "איטי מהמתוכנן", "Slower than planned") : L(lang, "עוד אין מספיק נתונים לקצב", "Not enough data for pace yet");

  async function submit() {
    setBusy(true);
    try {
      const body = {
        ...answers,
        note: answers.note || null,
        sleepHours: rich.sleepHours,
        shortNights: rich.shortNights,
        pain: rich.painOn && rich.painArea.trim() ? { area: rich.painArea.trim(), days: rich.painDays, worse: rich.painWorse } : null,
        flags: rich.flags,
      };
      const res = await fetch("/api/coach/checkin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error();
      const out = (await res.json()) as { safety?: { level: number; responses: SafetyResponse[]; hideNumbers: boolean } };
      setSafety(out.safety && out.safety.level > 0 ? out.safety : null);
      toast(L(lang, "הבדיקה נשמרה", "Check-in saved"));
      await load();
      router.refresh();
    } catch {
      toast(L(lang, "לא נשמר. נסה שוב.", "Not saved. Try again."), "error");
    } finally {
      setBusy(false);
    }
  }

  async function resolve(approve: boolean) {
    if (!data?.pending) return;
    setBusy(true);
    const res = await fetch("/api/coach/approve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ insightId: data.pending.id, approve }) });
    setBusy(false);
    if (!res.ok) return toast(L(lang, "הפעולה נכשלה", "That didn't work"), "error");
    setResolved(approve ? "APPROVED" : "REJECTED");
    toast(approve ? L(lang, "היעדים עודכנו", "Targets updated") : L(lang, "ההצעה נדחתה — שום דבר לא השתנה", "Declined — nothing changed"));
    router.refresh();
  }

  const lc = data.lifeCoach;
  const measure: MeasureData | null =
    !measureClosed && lc?.prompt && data.measurements && (lc.prompt.needWeight || lc.prompt.needWaist)
      ? { mode: lc.prompt.mode, needWeight: lc.prompt.needWeight, needWaist: lc.prompt.needWaist, weight: data.measurements.weight, waist: data.measurements.waist }
      : null;
  // During the opening 48 hours the screen is only about the starting point; the first
  // weekly check-in comes on the user's day.
  if (lc?.baseline.active && !lc.weekly.open) {
    return (
      <div className="space-y-5">
        {measure ? (
          <MeasureBlock lang={lang} d={measure} onDone={() => { setMeasureClosed(true); load(); }} />
        ) : (
          <section className="rounded-card bg-surface p-4 shadow-lift">
            <div className="flex items-center gap-2 font-semibold"><Check size={18} className="text-sage" /> {L(lang, "נקודת ההתחלה נשמרה", "Starting point saved")}</div>
          </section>
        )}
        <p className="text-sm text-muted">{L(lang, "הבדיקה השבועית הראשונה תגיע ביום שבחרת בהגדרות (ברירת מחדל: ראשון בבוקר).", "Your first weekly check-in comes on the day set in Settings (default: Sunday morning).")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {measure && <MeasureBlock lang={lang} d={measure} onDone={() => { setMeasureClosed(true); load(); }} />}
      <section className="rounded-card bg-surface p-4 shadow-lift">
        <h2 className="mb-2 font-bold">{L(lang, "מה קרה השבוע", "What happened this week")}</h2>
        <ul className="space-y-1.5 text-[15px] leading-relaxed">
          {a.summary.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-[14px] bg-surface-2 p-3">
            <div className="text-xs text-muted">{L(lang, "קצב ההתקדמות", "Pace")}</div>
            <div className="mt-0.5 flex items-center gap-1.5 font-semibold">
              {a.pace === "on_track" ? <Check size={16} className="text-sage" /> : a.pace === "too_fast" ? <ArrowDown size={16} className="text-coral-strong" /> : a.pace === "too_slow" ? <ArrowUp size={16} className="text-warn" /> : <Minus size={16} />}
              {paceText}
            </div>
            {a.rateKgPerWeek != null && <div className="text-xs text-muted ltr">{a.rateKgPerWeek > 0 ? "+" : ""}{a.rateKgPerWeek} kg/wk · {L(lang, "יעד", "goal")} {a.targetRateKgPerWeek > 0 ? "+" : ""}{a.targetRateKgPerWeek}</div>}
          </div>
          <div className="rounded-[14px] bg-surface-2 p-3">
            <div className="text-xs text-muted">{L(lang, "הוצאה קלורית משוערת", "Est. expenditure")}</div>
            <div className="num ltr mt-1 text-[28px]">{a.expenditure.estimate ?? "—"}</div>
            <div className="text-[11px] text-muted">
              {a.expenditure.method === "blend" ? L(lang, "משולב: נתונים + נוסחה", "data + formula") : a.expenditure.method === "data" ? L(lang, "מהנתונים שלך", "from your data") : a.expenditure.method === "formula" ? L(lang, "לפי נוסחה בלבד", "formula only") : ""}
            </div>
          </div>
        </div>
        {a.qualityNotes.length > 0 && (
          <ul className="mt-3 space-y-1 text-xs text-muted">
            {a.qualityNotes.map((n, i) => (
              <li key={i}>• {n}</li>
            ))}
          </ul>
        )}
      </section>

      {data.pending && !resolved && data.pending.action && (
        <section className="rounded-card bg-coral-soft p-4">
          <div className="flex items-start gap-3">
            <Pilot size={40} mood="focus" className="shrink-0" />
            <div className="min-w-0">
              <h2 className="font-bold">{L(lang, "ההצעה שלי לשבוע הבא", "My suggestion for next week")}</h2>
              <p className="mt-1 text-[14.5px] leading-relaxed">{data.pending.body}</p>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-4 gap-2 text-center">
            {[
              { v: data.pending.action.calories_kcal, cur: a.current?.calories, l: L(lang, "קלוריות", "kcal") },
              { v: data.pending.action.protein_g, cur: a.current?.protein, l: L(lang, "חלבון", "protein") },
              { v: data.pending.action.carbs_g, cur: a.current?.carbs, l: L(lang, "פחמימות", "carbs") },
              { v: data.pending.action.fat_g, cur: a.current?.fat, l: L(lang, "שומן", "fat") },
            ].map((x) => (
              <div key={x.l} className="rounded-[12px] bg-surface p-2">
                <div className="num ltr text-[24px]">{x.v}</div>
                {x.cur != null && x.cur !== x.v && <div className="text-[11px] text-muted line-through ltr">{x.cur}</div>}
                <div className="text-[11px] text-muted">{x.l}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button disabled={busy} onClick={() => resolve(true)}>{L(lang, "אישור", "Approve")}</Button>
            <Button variant="secondary" disabled={busy} onClick={() => resolve(false)}>{L(lang, "להשאיר כמו שזה", "Keep as is")}</Button>
          </div>
          <p className="mt-2 text-xs text-muted">{L(lang, "שום שינוי לא קורה בלי האישור שלך. היעדים הקודמים נשמרים בהיסטוריה.", "Nothing changes without your approval. Previous targets stay in history.")}</p>
        </section>
      )}

      {safety ? (
        <SafetyCard level={safety.level} responses={safety.responses} onCleared={() => setSafety(null)} />
      ) : data.hold ? (
        <SafetyCard level={data.hold.level} responses={data.hold.responses} onCleared={() => load()} />
      ) : null}

      {resolved && (
        <div className="rounded-card bg-sage-soft p-4 font-medium">
          {resolved === "APPROVED" ? L(lang, "היעדים החדשים פעילים מהיום. נבדוק שוב בעוד שבוע.", "New targets are active from today. We'll re-check next week.") : L(lang, "בסדר גמור — ממשיכים עם היעדים הנוכחיים.", "All good — we'll keep your current targets.")}
        </div>
      )}

      {!data.checkin ? (
        <section className="space-y-5 rounded-card bg-surface p-4 shadow-lift">
          <h2 className="font-bold">{L(lang, "כמה שאלות קצרות", "A few quick questions")}</h2>
          <Scale label={L(lang, "אנרגיה ועייפות השבוע", "Energy / fatigue this week")} value={answers.energy} onChange={(v) => setAnswers({ ...answers, energy: v })} low={L(lang, "עייף מאוד", "exhausted")} high={L(lang, "מלא אנרגיה", "energised")} />
          <Scale label={L(lang, "מוכנות לאימון", "Ready to train")} value={answers.readiness} onChange={(v) => setAnswers({ ...answers, readiness: v })} low={L(lang, "לא מוכן", "not ready")} high={L(lang, "מוכן לגמרי", "fully ready")} />
          <Scale label={L(lang, "רעב", "Hunger")} value={answers.hunger} onChange={(v) => setAnswers({ ...answers, hunger: v })} low={L(lang, "כמעט לא", "barely")} high={L(lang, "כל הזמן", "constant")} />
          <Scale label={L(lang, "איכות שינה", "Sleep quality")} value={answers.sleep} onChange={(v) => setAnswers({ ...answers, sleep: v })} low={L(lang, "גרועה", "poor")} high={L(lang, "מצוינת", "great")} />
          <Scale label={L(lang, "סטרס", "Stress")} value={answers.stress} onChange={(v) => setAnswers({ ...answers, stress: v })} low={L(lang, "רגוע", "calm")} high={L(lang, "גבוה", "high")} />
          <fieldset className="space-y-2" data-testid="rich-sleep">
            <legend className="font-medium">{L(lang, "שינה השבוע", "Sleep this week")}</legend>
            <label className="flex items-center justify-between gap-3 text-sm">
              {L(lang, "בערך כמה שעות בלילה?", "About how many hours a night?")}
              <input type="number" inputMode="decimal" min={0} max={14} step={0.5} value={rich.sleepHours ?? ""} onChange={(e) => setRich({ ...rich, sleepHours: e.target.value === "" ? null : Number(e.target.value) })} className="h-11 w-20 rounded-[12px] border border-line bg-surface px-2 text-center" data-testid="sleep-hours" />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              {L(lang, "כמה לילות ברצף ישנת פחות מ-5 שעות?", "Nights in a row under 5 hours?")}
              <input type="number" inputMode="numeric" min={0} max={7} value={rich.shortNights ?? ""} onChange={(e) => setRich({ ...rich, shortNights: e.target.value === "" ? null : Number(e.target.value) })} className="h-11 w-20 rounded-[12px] border border-line bg-surface px-2 text-center" data-testid="short-nights" />
            </label>
          </fieldset>
          <fieldset className="space-y-2" data-testid="rich-pain">
            <legend className="font-medium">{L(lang, "כאב", "Pain")}</legend>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="h-5 w-5" checked={rich.painOn} onChange={(e) => setRich({ ...rich, painOn: e.target.checked })} data-testid="pain-on" />
              {L(lang, "יש כאב שמפריע (מפרק, שריר, גב)", "Pain that bothers me (joint, muscle, back)")}
            </label>
            {rich.painOn && (
              <div className="space-y-2 rounded-[14px] bg-paper p-3 text-sm">
                <input value={rich.painArea} onChange={(e) => setRich({ ...rich, painArea: e.target.value })} maxLength={40} placeholder={L(lang, "איפה? למשל ברך ימין", "Where? e.g. right knee")} className="h-11 w-full rounded-[12px] border border-line bg-surface px-3" data-testid="pain-area" />
                <div className="grid grid-cols-2 gap-2">
                  {(["1-2", "3+"] as const).map((d) => (
                    <button key={d} type="button" aria-pressed={rich.painDays === d} onClick={() => setRich({ ...rich, painDays: d })} className={`min-h-11 rounded-[12px] font-semibold ${rich.painDays === d ? "bg-ink text-paper" : "bg-surface-2"}`} data-testid={`pain-days-${d}`}>
                      {d === "1-2" ? L(lang, "יום-יומיים", "1–2 days") : L(lang, "3 ימים ומעלה", "3+ days")}
                    </button>
                  ))}
                </div>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" className="h-5 w-5" checked={rich.painWorse} onChange={(e) => setRich({ ...rich, painWorse: e.target.checked })} data-testid="pain-worse" />
                  {L(lang, "הכאב מחמיר", "It's getting worse")}
                </label>
              </div>
            )}
          </fieldset>
          <fieldset className="space-y-1" data-testid="rich-flags">
            <legend className="font-medium">{L(lang, "השבוע קרה אחד מאלה? (אפשר לסמן כמה)", "Did any of these happen this week?")}</legend>
            {([
              ["chest_breath_faint", L(lang, "כאב בחזה, קוצר נשימה או עילפון באימון או אחריו", "Chest pain, shortness of breath or fainting")],
              ["dehydration", L(lang, "סחרחורת חזקה, בלבול או כמעט בלי שתן", "Strong dizziness, confusion or almost no urine")],
              ["eating_loss_of_control", L(lang, "רעב קיצוני או אכילה שיצאה משליטה, יותר מפעם אחת", "Extreme hunger or eating out of control, more than once")],
              ["compensating", L(lang, "דילגתי על ארוחות כדי לפצות", "Skipped meals to make up")],
              ["extreme_fatigue", L(lang, "עייפות קיצונית שלא עוברת", "Extreme fatigue that doesn't pass")],
              ["cycle_change", L(lang, "שינוי משמעותי במחזור החודשי", "A significant change in my menstrual cycle")],
            ] as Array<[string, string]>).map(([k, label]) => (
              <label key={k} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={rich.flags.includes(k)}
                  onChange={(e) => setRich({ ...rich, flags: e.target.checked ? [...rich.flags, k] : rich.flags.filter((f) => f !== k) })}
                  data-testid={`flag-${k}`}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <div>
            <div className="mb-1.5 font-medium">{L(lang, "כמה אימונים מתאים לך בשבוע הבא?", "How many workouts suit you next week?")}</div>
            <div className="grid grid-cols-7 gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <button key={n} onClick={() => setAnswers({ ...answers, workoutsNextWeek: n })} aria-pressed={answers.workoutsNextWeek === n} className={`h-11 rounded-[12px] font-semibold ${answers.workoutsNextWeek === n ? "bg-ink text-paper" : "bg-surface-2"}`}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-1.5 block font-medium">{L(lang, "משהו שחשוב שאדע? (לא חובה)", "Anything I should know? (optional)")}</span>
            <textarea value={answers.note} onChange={(e) => setAnswers({ ...answers, note: e.target.value })} rows={3} maxLength={600} className="w-full rounded-[14px] border border-line bg-surface p-3" />
          </label>
          <Button size="lg" className="w-full" disabled={busy} onClick={submit}>
            {L(lang, "שליחת הבדיקה", "Submit check-in")}
          </Button>
        </section>
      ) : (
        <section className="rounded-card bg-surface p-4 shadow-lift">
          <div className="flex items-center gap-2 font-semibold">
            <Check size={18} className="text-sage" /> {L(lang, "הבדיקה של השבוע הושלמה", "This week's check-in is done")}
          </div>
          <p className="mt-1 text-sm text-muted">{a.reason}</p>
          {a.expected && <p className="mt-1 text-sm text-muted">{a.expected}</p>}
        </section>
      )}
    </div>
  );
}
