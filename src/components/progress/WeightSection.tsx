"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { LineChart } from "../ui/Charts";
import { Segmented } from "../ui/Segmented";
import { Sheet } from "../ui/Sheet";
import { Stepper } from "../ui/Stepper";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/Misc";
import { toast } from "../ui/Toast";

interface P {
  date: string;
  kg: number;
  trend: number;
}

export default function WeightSection({ lang, series, rate, goalWeight, openLog, today }: { lang: Lang; series: P[]; rate: number | null; goalWeight: number | null; openLog: boolean; today: string }) {
  const router = useRouter();
  const [range, setRange] = useState<"30" | "90" | "all">("30");
  const [open, setOpen] = useState(openLog);
  const last = series[series.length - 1];
  const [kg, setKg] = useState(last ? Math.round(last.kg * 10) / 10 : 70);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => {
    if (range === "all") return series;
    const n = Number(range);
    const cutoff = new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10);
    return series.filter((p) => p.date >= cutoff);
  }, [series, range, today]);

  const weekAgo = series.filter((p) => p.date <= new Date(Date.parse(today) - 7 * 86_400_000).toISOString().slice(0, 10)).pop();

  async function save() {
    setBusy(true);
    const res = await fetch("/api/weight", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ valueKg: kg, measuredAt: date }) });
    setBusy(false);
    if (!res.ok) return toast(L(lang, "לא נשמר. נסה שוב.", "Not saved. Try again."), "error");
    toast(L(lang, "המשקל נשמר", "Weight saved"));
    setOpen(false);
    router.replace("/progress");
    router.refresh();
  }

  return (
    <section aria-label={L(lang, "משקל", "Weight")}>
      <div className="rounded-card bg-surface p-4 shadow-lift">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-sm text-muted">{series.length >= 2 ? L(lang, "משקל (מגמה)", "Weight (trend)") : L(lang, "משקל", "Weight")}</div>
            <div className="flex items-baseline gap-1.5">
              <span className="num ltr text-[52px]">{last ? (series.length >= 2 ? last.trend : last.kg).toFixed(1) : "—"}</span>
              <span className="text-sm text-muted">{L(lang, 'ק"ג', "kg")}</span>
            </div>
            <div className="text-xs text-muted">
              {last && <>{L(lang, "שקילה אחרונה", "Last weigh-in")}: <span className="ltr">{last.kg} kg</span></>}
              {series.length < 2 && last && (
                <span className="mt-0.5 block">{L(lang, "נדרשות לפחות שתי שקילות בימים שונים כדי להציג מגמה.", "At least two weigh-ins on different days are needed to show a trend.")}</span>
              )}
              {series.length >= 2 && weekAgo && last && (
                <>
                  {" · "}
                  {L(lang, "שבוע", "7 days")}: <span className="ltr">{(last.trend - weekAgo.trend > 0 ? "+" : "") + (last.trend - weekAgo.trend).toFixed(1)}</span>
                </>
              )}
            </div>
          </div>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus size={16} /> {L(lang, "שקילה", "Weigh in")}
          </Button>
        </div>

        {series.length >= 2 ? (
          <>
            <div className="mt-4">
              <LineChart
                series={[
                  { points: shown.map((p) => ({ x: p.date, y: p.kg })), color: "rgb(var(--muted))", dots: true, width: 0 },
                  { points: shown.map((p) => ({ x: p.date, y: p.trend })), color: "rgb(var(--coral))", width: 3 },
                ]}
                goal={goalWeight}
              />
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <div className="w-48">
                <Segmented size="sm" value={range} onChange={setRange} options={[{ value: "30", label: L(lang, "30 יום", "30d") }, { value: "90", label: L(lang, "90 יום", "90d") }, { value: "all", label: L(lang, "הכול", "All") }]} />
              </div>
              {rate != null && (
                <div className="text-end text-sm">
                  <span className="num ltr text-xl">{rate > 0 ? "+" : ""}{rate}</span> <span className="text-muted">{L(lang, 'ק"ג/שבוע', "kg/wk")}</span>
                </div>
              )}
            </div>
            <p className="mt-2 text-xs text-muted">
              {L(lang, "נקודות אפורות = שקילות; הקו הכתום = מגמה מוחלקת. שקילה בודדת זזה עם מים ומלח — המגמה היא מה שחשוב.", "Grey dots = weigh-ins; orange line = smoothed trend. Single readings move with water and salt — the trend is what matters.")}
              {goalWeight ? L(lang, " הקו הירוק = משקל היעד.", " Green line = goal weight.") : ""}
            </p>
          </>
        ) : (
          <div className="mt-4">
            <EmptyState title={L(lang, "עוד אין מספיק שקילות לגרף", "Not enough weigh-ins for a chart yet")} body={L(lang, "שקילה בבוקר, אחרי שירותים ולפני אוכל, 2–4 פעמים בשבוע.", "Weigh in mornings, after the bathroom and before eating, 2–4 times a week.")} />
          </div>
        )}
      </div>

      <Sheet open={open} onClose={() => setOpen(false)} title={L(lang, "רישום משקל", "Log weight")} closeLabel={L(lang, "סגירה", "Close")}>
        <Stepper value={kg} onChange={setKg} step={0.1} decimals={1} min={25} max={400} unit={L(lang, 'ק"ג', "kg")} size="lg" />
        <label className="mt-4 block">
          <span className="mb-1 block text-sm text-muted">{L(lang, "תאריך", "Date")}</span>
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className="h-12 w-full rounded-[14px] border border-line bg-surface px-3" />
        </label>
        <Button size="lg" className="mt-5 w-full" disabled={busy} onClick={save}>
          {L(lang, "שמירה", "Save")}
        </Button>
      </Sheet>
    </section>
  );
}
