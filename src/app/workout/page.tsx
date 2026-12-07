import Link from "next/link";
import { Activity, ChevronLeft, Dumbbell, Play, Plus, Settings2 } from "lucide-react";
import { requirePageViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { getActivePlan, listWorkouts, nextPlanDay, recentMuscleLoad, workoutDates } from "@/lib/repo/workouts";
import { getHabits, listCommitments, unreadCount } from "@/lib/repo/coach";
import { muscleRecovery, overallReadiness } from "@/lib/training/progression";
import { addDays, todayLocal, weekStart } from "@/lib/time";
import { L, fmtDate } from "@/lib/i18n-inline";
import AppShell, { PageHeader } from "@/components/AppShell";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Misc";
import { Ring } from "@/components/ui/Rings";
import WorkoutHistoryItem from "@/components/workout/WorkoutHistoryItem";
import MarkWorkoutDone from "@/components/workout/MarkWorkoutDone";
import ReadinessCheckin from "@/components/workout/ReadinessCheckin";

export const runtime = "edge";

const MUSCLE_HE: Record<string, string> = {
  chest: "חזה", back: "גב", shoulders: "כתפיים", biceps: "יד קדמית", triceps: "יד אחורית", quads: "ירך קדמית",
  hamstrings: "ירך אחורית", glutes: "ישבן", calves: "שוקיים", core: "בטן", forearms: "אמות",
};

export default async function WorkoutPage() {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  const db = getDb();
  const today = todayLocal(viewer.tz);
  const [plan, workouts, loads, habits, commitments, dates, unread] = await Promise.all([
    getActivePlan(db, viewer.userId),
    listWorkouts(db, viewer.userId, 12),
    recentMuscleLoad(db, viewer.userId),
    getHabits(db, viewer.userId, today, today),
    listCommitments(db, viewer.userId),
    workoutDates(db, viewer.userId, addDays(today, -10), today),
    unreadCount(db, viewer.userId),
  ]);
  const next = await nextPlanDay(db, viewer.userId, plan);
  const planned = commitments.find((c) => c.kind === "workouts_per_week")?.target_value ?? plan?.days_per_week ?? viewer.profile.training_days_per_week ?? null;
  const thisWeek = dates.filter((d) => d >= weekStart(today)).length;

  const h = habits[0];
  const statuses = loads.map((m) => ({ ...m, status: muscleRecovery(m, h?.soreness ?? null, h?.sleep_hours ?? null) }));
  let streak = 0;
  for (let i = 0; i < 10; i++) {
    if (dates.includes(addDays(today, -i))) streak++;
    else if (i > 0) break;
  }
  const readiness = overallReadiness(statuses.map((s) => s.status), streak, h?.energy ?? null, h?.sleep_hours ?? null);

  return (
    <AppShell lang={lang} active="workout" unread={unread} fab={next ? { href: `/workout/session?day=${next.id}`, label: L(lang, "התחל אימון", "Start workout"), icon: "play" } : { href: "/workout/session?free=1", label: L(lang, "אימון חופשי", "Free workout"), icon: "plus" }}>
      <PageHeader
        title={L(lang, "אימונים", "Training")}
        subtitle={planned ? L(lang, `${thisWeek} מתוך ${planned} אימונים השבוע`, `${thisWeek} of ${planned} workouts this week`) : undefined}
        action={
          <Link href="/workout/plans" aria-label={L(lang, "תוכניות", "Plans")} className="grid h-11 w-11 place-items-center rounded-full bg-surface shadow-lift">
            <Settings2 size={20} />
          </Link>
        }
      />
      <div className="-mt-2 mb-4">
        <MarkWorkoutDone lang={lang} next={next ? { id: next.id, name: next.name } : null} today={todayLocal(viewer.tz)} yesterday={addDays(todayLocal(viewer.tz), -1)} />
      </div>

      {next && plan ? (
        <section className="rounded-hero bg-coral-strong p-5 text-on-coral shadow-lift">
          <div className="text-sm opacity-85">{L(lang, "האימון הבא", "Next workout")} · {plan.name}</div>
          <h2 className="mt-0.5 text-2xl font-extrabold">{next.name}</h2>
          <ul className="mt-3 space-y-1.5 text-[15px]">
            {next.exercises.map((e) => (
              <li key={e.id} className="flex justify-between gap-2">
                <span className="truncate">{e.exercise_name.replace(/\s*\(.*\)/, "")}</span>
                <span className="shrink-0 opacity-85 ltr">
                  {e.target_sets}×{e.rep_min}–{e.rep_max}
                </span>
              </li>
            ))}
          </ul>
          <Link href={`/workout/session?day=${next.id}`} className="mt-4 flex h-12 items-center justify-center gap-2 rounded-[14px] bg-surface font-semibold text-ink">
            <Play size={18} /> {L(lang, "התחלת אימון", "Start workout")}
          </Link>
        </section>
      ) : (
        <EmptyState
          title={L(lang, "בוחרים תוכנית ומתחילים", "Pick a plan and start")}
          body={L(lang, "תוכניות מוכנות לחדר כושר, לבית או למשקל גוף — אפשר לשנות הכול אחר כך.", "Ready-made plans for the gym, home or bodyweight — editable later.")}
          action={<ButtonLink href="/workout/plans">{L(lang, "לבחירת תוכנית", "Choose a plan")}</ButtonLink>}
        />
      )}

      {plan && plan.days.length > 1 && (
        <section className="mt-4">
          <p className="mb-2 px-1 text-sm text-muted">{L(lang, "או אימון אחר מהתוכנית:", "Or another day from the plan:")}</p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar">
            {plan.days.filter((d) => d.id !== next?.id).map((d) => (
              <Link key={d.id} href={`/workout/session?day=${d.id}`} className="flex h-11 shrink-0 items-center gap-2 rounded-pill border border-line bg-surface px-4 text-sm font-medium">
                <Dumbbell size={16} /> {d.name}
              </Link>
            ))}
            <Link href="/workout/session?free=1" className="flex h-11 shrink-0 items-center gap-2 rounded-pill border border-dashed border-line px-4 text-sm font-medium text-muted">
              <Plus size={16} /> {L(lang, "אימון חופשי", "Free workout")}
            </Link>
          </div>
        </section>
      )}

      <section id="recovery" className="mt-7" aria-label={L(lang, "התאוששות", "Recovery")}>
        <h2 className="mb-2.5 px-1 text-[17px] font-bold">{L(lang, "התאוששות", "Recovery")}</h2>
        <div className="rounded-card bg-surface p-4 shadow-lift">
          <div className="flex items-center gap-4">
            <Ring value={readiness / 100} size={72} stroke={8} color={readiness >= 70 ? "rgb(var(--sage))" : readiness >= 45 ? "rgb(var(--carbs))" : "rgb(var(--coral))"}>
              <span className="num ltr text-[26px]">{readiness}</span>
            </Ring>
            <div className="min-w-0">
              <div className="font-semibold">
                {readiness >= 70 ? L(lang, "מוכנות טובה לאימון", "Good to train") : readiness >= 45 ? L(lang, "כדאי אימון מתון", "Go moderate today") : L(lang, "הגוף צריך מנוחה", "Your body needs rest")}
              </div>
              <p className="text-xs leading-relaxed text-muted">
                {L(lang, "הערכה לפי עומס האימונים האחרונים, ימים ברצף ודיווחי שינה/עייפות. לא אבחנה רפואית.", "Estimate from recent training load, consecutive days and sleep/fatigue reports. Not a medical assessment.")}
              </p>
            </div>
          </div>
          <ReadinessCheckin lang={lang} sleepHours={h?.sleep_hours ?? null} energy={h?.energy ?? null} />
          {statuses.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {statuses.sort((a, b) => a.hoursSince - b.hoursSince).map((m) => (
                <span key={m.muscle} className={`inline-flex h-8 items-center gap-1.5 rounded-pill px-3 text-xs font-medium ${m.status === "ready" ? "bg-sage-soft text-sage" : m.status === "recovering" ? "bg-carbs-soft text-warn" : "bg-coral-soft text-coral-strong"}`}>
                  <Activity size={13} />
                  {lang === "he" ? MUSCLE_HE[m.muscle] ?? m.muscle : m.muscle}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="mt-7" aria-label={L(lang, "היסטוריה", "History")}>
        <div className="mb-2.5 flex items-center justify-between px-1">
          <h2 className="text-[17px] font-bold">{L(lang, "אימונים אחרונים", "Recent workouts")}</h2>
          <Link href="/progress#strength" className="flex items-center text-sm font-medium text-muted">
            {L(lang, "גרפים", "Charts")} <ChevronLeft size={16} className="ltr:rotate-180" />
          </Link>
        </div>
        {workouts.length === 0 ? (
          <EmptyState title={L(lang, "עוד אין אימונים", "No workouts yet")} body={L(lang, "אחרי האימון הראשון תראה כאן היסטוריה, נפח ושיאים.", "After your first workout you'll see history, volume and records here.")} mood="focus" />
        ) : (
          <ul className="space-y-2.5">
            {workouts.map((w) => (
              <WorkoutHistoryItem
                key={w.id}
                lang={lang}
                w={{ id: w.id, name: w.name, date: w.local_date ? fmtDate(w.local_date, lang, { weekday: "short", day: "numeric", month: "short" }) : "", duration: w.duration_minutes, volume: w.volume, sets: w.sets.filter((s) => s.set_type !== "warmup").length, exercises: w.exercises, detail: w.sets.map((s) => ({ name: s.exercise_name, reps: s.reps, weight: s.weight_kg, type: s.set_type ?? "normal" })) }}
              />
            ))}
          </ul>
        )}
      </section>
    </AppShell>
  );
}
