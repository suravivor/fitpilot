import { requirePageViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { getActiveGoal, getActiveNutritionTarget, listBodyMeasurements, listWeightEntries } from "@/lib/db";
import { getDailyTotals } from "@/lib/repo/meals";
import { trainedExercises, workoutDates } from "@/lib/repo/workouts";
import { listCommitments, unreadCount } from "@/lib/repo/coach";
import { dailyWeights, trendSeries, weeklyRate } from "@/lib/coach/weight";
import { buildReport } from "@/lib/coach/report";
import { addDays, todayLocal, weekStart } from "@/lib/time";
import { L } from "@/lib/i18n-inline";
import AppShell, { PageHeader } from "@/components/AppShell";
import { Bars } from "@/components/ui/Charts";
import { Pilot } from "@/components/ui/Pilot";
import WeightSection from "@/components/progress/WeightSection";
import MeasurementsSection from "@/components/progress/MeasurementsSection";
import StrengthSection from "@/components/progress/StrengthSection";
import ReportTabs from "@/components/progress/ReportTabs";
import TargetsExplained from "@/components/progress/TargetsExplained";

export const runtime = "edge";

export default async function ProgressPage({ searchParams }: { searchParams: { log?: string } }) {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  const db = getDb();
  const today = todayLocal(viewer.tz);
  const [entries, measurements, daily, target, goal, wDates, exercises, commitments, unread] = await Promise.all([
    listWeightEntries(db, viewer.userId, 180),
    listBodyMeasurements(db, viewer.userId, 200),
    getDailyTotals(db, viewer.userId, addDays(today, -59), today),
    getActiveNutritionTarget(db, viewer.userId),
    getActiveGoal(db, viewer.userId),
    workoutDates(db, viewer.userId, addDays(today, -62), today),
    trainedExercises(db, viewer.userId),
    listCommitments(db, viewer.userId),
    unreadCount(db, viewer.userId),
  ]);
  const weights = dailyWeights(entries);
  const series = trendSeries(weights);
  const rate = weeklyRate(weights, today);
  const planned = commitments.find((c) => c.kind === "workouts_per_week")?.target_value ?? viewer.profile.training_days_per_week ?? null;
  const week = buildReport("week", today, daily, target, weights, wDates, planned, goal?.goal_type ?? null, lang);
  const month = buildReport("month", today, daily, target, weights, wDates, planned, goal?.goal_type ?? null, lang);

  const last14 = Array.from({ length: 14 }, (_, i) => {
    const date = addDays(today, i - 13);
    const d = daily.find((x) => x.date === date);
    return { x: date, calories: d?.calories ?? null, protein: d?.protein ?? null };
  });
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const ws = addDays(weekStart(today), (i - 7) * 7);
    const we = addDays(ws, 6);
    return { x: ws, y: wDates.filter((d) => d >= ws && d <= we).length };
  });
  const dm = (s: string) => s.slice(8) + "/" + s.slice(5, 7);

  return (
    <AppShell lang={lang} active="progress" unread={unread}>
      <PageHeader title={L(lang, "התקדמות", "Progress")} />

      <WeightSection
        lang={lang}
        series={series.map((p) => ({ date: p.date, kg: Math.round(p.kg * 10) / 10, trend: p.trend }))}
        rate={rate?.kgPerWeek ?? null}
        goalWeight={goal?.target_value ?? null}
        openLog={searchParams.log === "weight"}
        today={today}
      />

      <TargetsExplained />

      <section className="mt-7" aria-label={L(lang, "דוח המאמן", "Coach report")}>
        <div className="mb-2.5 flex items-center gap-2 px-1">
          <Pilot size={28} mood="focus" />
          <h2 className="text-[17px] font-bold">{L(lang, "מה המאמן רואה", "What your coach sees")}</h2>
        </div>
        <ReportTabs lang={lang} week={week} month={month} />
      </section>

      <section className="mt-7" aria-label={L(lang, "תזונה", "Nutrition")}>
        <h2 className="mb-2.5 px-1 text-[17px] font-bold">{L(lang, "קלוריות — 14 ימים", "Calories — 14 days")}</h2>
        <div className="rounded-card bg-surface p-4 shadow-lift">
          <Bars data={last14.map((d) => ({ x: d.x, y: d.calories }))} target={target?.calories_kcal ?? null} fmtX={(s) => s.slice(8)} />
          <p className="mt-2 text-xs text-muted">{L(lang, "הקו המקווקו הוא היעד היומי. ימים בלי תיעוד מוצגים ריקים.", "The dashed line is your daily target. Days without logging are empty.")}</p>
        </div>
        <h2 className="mb-2.5 mt-5 px-1 text-[17px] font-bold">{L(lang, "חלבון — 14 ימים", "Protein — 14 days")}</h2>
        <div className="rounded-card bg-surface p-4 shadow-lift">
          <Bars data={last14.map((d) => ({ x: d.x, y: d.protein }))} target={target?.protein_g ?? null} color="rgb(var(--protein))" overColor="rgb(var(--protein))" fmtX={(s) => s.slice(8)} />
        </div>
      </section>

      <section className="mt-7" aria-label={L(lang, "תדירות אימונים", "Training frequency")}>
        <h2 className="mb-2.5 px-1 text-[17px] font-bold">{L(lang, "אימונים בשבוע", "Workouts per week")}</h2>
        <div className="rounded-card bg-surface p-4 shadow-lift">
          <Bars data={weeks} target={planned} color="rgb(var(--sage))" overColor="rgb(var(--sage))" fmtX={dm} height={110} />
        </div>
      </section>

      <StrengthSection lang={lang} exercises={exercises.map((e) => e.name)} />

      <MeasurementsSection lang={lang} measurements={measurements.map((m) => ({ type: m.measurement_type, value: m.value_cm, date: m.measured_at }))} />

      <p className="mt-8 px-1 text-xs leading-relaxed text-muted">
        {L(lang, "אחוז שומן אינו מוצג: בלי שיטת מדידה אמינה (DEXA וכדומה) הערכה כזו לא מדויקת מספיק. היקף מותניים ומגמת משקל הם מדדים טובים יותר למעקב ביתי.", "Body-fat % isn't shown: without a reliable method (e.g. DEXA) such estimates aren't accurate enough. Waist and weight trend are better home metrics.")}
      </p>
    </AppShell>
  );
}
