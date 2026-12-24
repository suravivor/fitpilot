import SafetyBanner from "@/components/coach/SafetyBanner";
import Greeting from "@/components/home/Greeting";
import Link from "next/link";
import { Check, ChevronLeft, Dumbbell, Scale, Search, Moon } from "lucide-react";
import { requirePageViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { buildSnapshot } from "@/lib/coach/snapshot";
import { buildExtras, deliverDue } from "@/lib/coach/engine";
import { dailyPlan, isTrainingDay } from "@/lib/coach/rules";
import { unreadCount } from "@/lib/repo/coach";
import { getDiary } from "@/lib/repo/meals";
import { nextMealProtein, totalsBySlot, SLOT_LABEL_HE, SLOT_ORDER } from "@/lib/food/protein";
import { addDays, localMinutes, weekStart } from "@/lib/time";
import { L, fmtDate } from "@/lib/i18n-inline";
import AppShell from "@/components/AppShell";
import { CalorieGauge, MacroLine, ProteinBar, Ring } from "@/components/ui/Rings";
import { Pilot } from "@/components/ui/Pilot";
import { ButtonLink } from "@/components/ui/Button";
import WaterQuick from "@/components/home/WaterQuick";
import { suggestWaterGoal, sweetDrinksOn, waterWeek } from "@/lib/hydration";

export const runtime = "edge";

const HE_DAYS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const EN_DAYS = ["S", "M", "T", "W", "T", "F", "S"];

export default async function HomePage() {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  const db = getDb();
  const s = await buildSnapshot(db, { userId: viewer.userId, locale: lang, tz: viewer.tz, name: viewer.displayName, profile: viewer.profile });
  const x = await buildExtras(db, s);
  await deliverDue(db, s, x, { push: false }); // morning brief etc. land in the coach inbox even without push
  const plan = dailyPlan(s, x);
  const unread = await unreadCount(db, viewer.userId);
  const t = s.target;
  const training = isTrainingDay(s);

  const bySlot = totalsBySlot(await getDiary(db, viewer.userId, s.today));
  const [wWeek, drinks] = await Promise.all([waterWeek(db, viewer.userId, s.today), sweetDrinksOn(db, viewer.userId, s.today)]);
  const wSug = suggestWaterGoal({ weightKg: s.trend.latest, activityLevel: viewer.profile.activity_level, healthNotes: [viewer.profile.allergies, viewer.profile.dietary_prefs].filter(Boolean).join(" ") || null });
  const waterGoalNote =
    (s.settings as { water_goal_custom?: number }).water_goal_custom === 1
      ? L(lang, "היעד שהגדרת", "Your own goal")
      : wSug.kind === "medical"
      ? L(lang, "דיווחת על מצב רפואי שעשוי להגביל שתייה — כדאי לקבוע יעד עם הרופא ולעדכן בהגדרות", "You reported a condition that may limit fluids — set a goal with your doctor in Settings")
      : wSug.kind === "suggested"
      ? L(lang, `יעד מוצע לפי משקל ופעילות (${wSug.basis}), לא המלצה רפואית`, "Suggested from weight and activity, not medical advice")
      : L(lang, "יעד כללי — אחרי שקילה היעד יותאם אישית", "General goal — it becomes personal after a weigh-in");
  const hint = s.target ? nextMealProtein(s.target.protein_g - s.todayTotals.protein, localMinutes(new Date(), viewer.tz), bySlot) : null;
  const wk = weekStart(s.today);
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(wk, i);
    const d = s.days14.find((x) => x.date === date);
    return { date, calories: d?.calories ?? 0, trained: s.workoutDates.includes(date), future: date > s.today };
  });

  const doneTasks = plan.tasks.filter((t) => t.done).length;

  return (
    <AppShell lang={lang} active="home" unread={unread} fab={{ href: "/log/photo", label: L(lang, "צלם ארוחה", "Snap meal"), icon: "camera" }}>
      <SafetyBanner />
      <header className="mb-2 flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted">{fmtDate(s.today, lang)}</p>
          <h1 className="text-[27px] font-extrabold leading-tight tracking-tight"><Greeting initial={plan.greeting} name={s.name} lang={lang} /></h1>
        </div>
        <Link href="/settings" aria-label={L(lang, "הגדרות ופרופיל", "Settings & profile")} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-surface text-lg font-bold shadow-lift">
          {(viewer.displayName ?? viewer.email).trim().charAt(0).toUpperCase()}
        </Link>
      </header>

      {/* Where do I stand today? */}
      <section aria-label={L(lang, "תמונת מצב יומית", "Today at a glance")} className="mt-2">
        <CalorieGauge
          eaten={s.todayTotals.calories}
          target={t?.calories_kcal ?? 0}
          labels={{
            left: L(lang, "קלוריות נותרו", "calories left"),
            over: L(lang, "מעל היעד היום", "over today's target"),
            eaten: L(lang, "נאכלו", "eaten"),
            target: L(lang, "יעד יומי", "daily target"),
            unit: "kcal",
          }}
        />
        {t && (
          <div className="mt-4 rounded-card bg-surface p-4 shadow-lift">
            <ProteinBar eaten={s.todayTotals.protein} target={t.protein_g} label={L(lang, "חלבון", "Protein")} leftLabel={L(lang, "נותרו", "left")} doneLabel={L(lang, "היעד הושג", "goal reached")} />
            <ul className="mt-2 grid grid-cols-4 gap-1 text-center text-xs" aria-label={L(lang, "חלבון לפי ארוחה", "Protein by meal")} data-testid="protein-by-slot">
              {SLOT_ORDER.map((k) => (
                <li key={k} className="rounded-[10px] bg-surface-2 px-1 py-1.5">
                  <span className="block text-muted">{lang === "he" ? SLOT_LABEL_HE[k] : k}</span>
                  {bySlot[k] == null ? (
                    <span className="block text-muted">{L(lang, "טרם נרשם", "—")}</span>
                  ) : (
                    <>
                      <span className="ltr block font-semibold text-protein">{Math.round(bySlot[k]!.protein)}g</span>
                      <span className="ltr block text-[11px] text-muted">{bySlot[k]!.kcal} kcal</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {hint && (
              <p className="mt-2 text-xs text-muted" data-testid="next-meal-protein">
                {L(
                  lang,
                  `לארוחה הבאה (${SLOT_LABEL_HE[hint.slot]}) כדאי לכוון לכ-${hint.grams} גרם חלבון${hint.mealsLeft > 1 ? `, כדי לסגור את היום ב-${hint.mealsLeft} ארוחות` : ""}.`,
                  `Next meal (${hint.slot}): aim for about ${hint.grams} g protein${hint.mealsLeft > 1 ? ` (${hint.mealsLeft} meals left)` : ""}.`
                )}
              </p>
            )}
            <div className="mt-4 flex gap-4">
              <MacroLine label={L(lang, "פחמימות", "Carbs")} eaten={s.todayTotals.carbs} target={t.carbs_g} color="bg-carbs" soft="bg-carbs-soft" leftLabel={L(lang, "נותרו", "left")} />
              <MacroLine label={L(lang, "שומן", "Fat")} eaten={s.todayTotals.fat} target={t.fat_g} color="bg-fat" soft="bg-fat-soft" leftLabel={L(lang, "נותרו", "left")} />
            </div>
          </div>
        )}
      </section>

      {/* What does the coach recommend? */}
      <section aria-label={L(lang, "המלצת המאמן", "Coach recommendation")} className="mt-6 flex items-start gap-3">
        <Pilot size={46} mood={plan.focus.kind === "done" || plan.focus.kind === "streak" ? "cheer" : plan.focus.kind === "recovery" || plan.focus.kind === "over" ? "calm" : "happy"} className="mt-1 shrink-0" />
        <div className="relative min-w-0 flex-1 rounded-card rounded-ss-[6px] bg-sage-soft p-4">
          <h2 className="font-bold leading-snug">{plan.focus.title}</h2>
          <p className="mt-1 text-[14.5px] leading-relaxed text-ink/80">{plan.focus.body}</p>
          {plan.focus.suggestions && plan.focus.suggestions.length > 0 && plan.focus.suggestionNote && (
            <p className="mt-3 text-xs text-ink/70" data-testid="suggestion-note">{plan.focus.suggestionNote}</p>
          )}
          {plan.focus.suggestions && plan.focus.suggestions.length > 0 && (
            <ul className="mt-3 space-y-2">
              {plan.focus.suggestions.map((sg) => (
                <li key={sg.key} className="rounded-[14px] bg-surface px-3 py-2.5">
                  <div className="text-sm font-medium">{sg.name}</div>
                  <div className="mt-0.5 text-xs text-muted">
                    <span className="ltr">{sg.macros.calories}</span> {L(lang, "קלוריות", "kcal")} · <span className="ltr text-protein font-semibold">{sg.macros.protein}g</span> {L(lang, "חלבון", "protein")}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {plan.focus.cta && (
            <ButtonLink href={plan.focus.cta.href} size="sm" variant="sage" className="mt-3">
              {plan.focus.cta.label}
            </ButtonLink>
          )}
          <Link href="/coach" className="mt-3 flex items-center gap-1 text-[13px] font-medium text-sage">
            {L(lang, "לשיחה עם המאמן", "Talk to your coach")}
            <ChevronLeft size={16} className="ltr:rotate-180" />
          </Link>
        </div>
      </section>

      {/* What should I do now? */}
      <section aria-label={L(lang, "משימות היום", "Today's tasks")} className="mt-7">
        <div className="mb-2.5 flex items-baseline justify-between px-1">
          <h2 className="text-[17px] font-bold">{L(lang, "המשימות של היום", "Today's tasks")}</h2>
          <span className="text-sm text-muted ltr">
            {doneTasks}/{plan.tasks.length}
          </span>
        </div>
        <ul className="overflow-hidden rounded-card bg-surface shadow-lift">
          {plan.tasks.map((task) => (
            <li key={task.kind} className="border-b border-line last:border-0">
              <Link href={task.href} className="flex items-center gap-3 px-4 py-3.5">
                {task.done ? (
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sage text-white dark:text-paper">
                    <Check size={18} strokeWidth={3} />
                  </span>
                ) : (
                  <Ring value={task.progress ?? 0} size={36} stroke={4} color={task.kind === "protein" ? "rgb(var(--protein))" : task.kind === "water" ? "rgb(var(--fat))" : "rgb(var(--coral))"} />
                )}
                <div className="min-w-0 flex-1">
                  <div className={`font-medium ${task.done ? "text-muted line-through decoration-1" : ""}`}>{task.title}</div>
                  {task.detail && <div className="text-xs text-muted">{task.detail}</div>}
                </div>
                <ChevronLeft size={18} className="shrink-0 text-muted ltr:rotate-180" />
              </Link>
            </li>
          ))}
        </ul>
        <WaterQuick lang={lang} water={s.habitsToday?.water_ml ?? 0} goal={s.waterGoalMl} extras={{ goalNote: waterGoalNote, weekAvgMl: wWeek.avgMl, drinks }} />
      </section>

      {/* Planned workout */}
      <section aria-label={L(lang, "אימון", "Workout")} className="mt-7">
        {s.workoutToday ? (
          <div className="flex items-center gap-3 rounded-card bg-sage-soft p-4">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-sage text-white dark:text-paper"><Check size={22} strokeWidth={3} /></span>
            <div>
              <div className="font-bold">{L(lang, "האימון של היום הושלם", "Today's workout is done")}</div>
              <div className="text-sm text-muted">{L(lang, "עכשיו התאוששות: חלבון, מים ושינה טובה.", "Now recover: protein, water and good sleep.")}</div>
            </div>
          </div>
        ) : training && s.nextDay ? (
          <div className="rounded-card bg-coral-soft p-4">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-coral-strong text-on-coral"><Dumbbell size={22} /></span>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-coral-strong">{L(lang, "מתוכנן להיום", "Planned for today")}</div>
                <div className="truncate text-lg font-bold">{s.nextDay.name}</div>
              </div>
            </div>
            <p className="mt-2 text-sm text-ink/75">
              {s.nextDay.exercises.slice(0, 4).map((e) => e.exercise_name.replace(/\s*\(.*\)/, "")).join(" · ")}
              {s.nextDay.exercises.length > 4 ? L(lang, ` ועוד ${s.nextDay.exercises.length - 4}`, ` +${s.nextDay.exercises.length - 4}`) : ""}
            </p>
            <ButtonLink href={`/workout/session?day=${s.nextDay.id}`} className="mt-3 w-full">
              {L(lang, "להתחיל אימון", "Start workout")}
            </ButtonLink>
          </div>
        ) : s.plan ? (
          <div className="flex items-center gap-3 rounded-card bg-surface p-4 shadow-lift">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-surface-2 text-muted"><Moon size={20} /></span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{L(lang, "היום יום מנוחה", "Rest day today")}</div>
              <div className="text-sm text-muted">{L(lang, `האימון הבא: ${s.nextDay?.name ?? ""}`, `Next: ${s.nextDay?.name ?? ""}`)}</div>
            </div>
            <Link href="/workout" className="text-sm font-semibold text-coral-strong">{L(lang, "לאימונים", "Training")}</Link>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-card bg-surface p-4 shadow-lift">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-coral-soft text-coral-strong"><Dumbbell size={20} /></span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{L(lang, "עוד אין תוכנית אימונים", "No training plan yet")}</div>
              <div className="text-sm text-muted">{L(lang, "בחירה בלחיצה מתוך תוכניות מוכנות", "Pick a ready-made plan in one tap")}</div>
            </div>
            <Link href="/workout/plans" className="text-sm font-semibold text-coral-strong">{L(lang, "לבחירה", "Choose")}</Link>
          </div>
        )}
      </section>

      {/* Am I progressing? */}
      <section aria-label={L(lang, "השבוע שלי", "My week")} className="mt-7">
        <div className="mb-2.5 flex items-baseline justify-between px-1">
          <h2 className="text-[17px] font-bold">{L(lang, "השבוע שלי", "My week")}</h2>
          <Link href="/progress" className="text-sm font-medium text-muted">{L(lang, "להתקדמות", "Progress")}</Link>
        </div>
        <div className="rounded-card bg-surface p-4 shadow-lift">
          <div className="grid grid-cols-7 items-end gap-2" style={{ height: 92 }}>
            {week.map((d, i) => {
              const pct = t && d.calories ? Math.min(1.15, d.calories / t.calories_kcal) : 0;
              const isToday = d.date === s.today;
              return (
                <div key={d.date} className="flex h-full flex-col items-center justify-end gap-1.5">
                  <div className="relative flex w-full flex-1 items-end justify-center">
                    <div className="flex h-full w-[62%] max-w-[26px] flex-col justify-end overflow-hidden rounded-[8px] bg-surface-2">
                      <div className={`w-full rounded-[8px] ${pct > 1.08 ? "bg-bad/70" : "bg-coral"}`} style={{ height: d.future ? 0 : `${Math.min(100, pct * 87)}%` }} />
                    </div>
                  </div>
                  <span className={`h-1.5 w-1.5 rounded-full ${d.trained ? "bg-sage" : "bg-transparent"}`} />
                  <span className={`text-[11px] ${isToday ? "rounded-pill bg-ink px-1.5 font-bold text-paper" : "text-muted"}`}>{(lang === "he" ? HE_DAYS : EN_DAYS)[i]}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-sm">
            <span>
              <span className="num ltr text-xl">{s.loggedDays7}</span> <span className="text-muted">{L(lang, "ימי תיעוד", "logged days")}</span>
            </span>
            <span>
              <span className="num ltr text-xl">{s.workoutsThisWeek}</span>
              {s.trainingDaysPerWeek ? <span className="text-muted ltr">/{s.trainingDaysPerWeek}</span> : null} <span className="text-muted">{L(lang, "אימונים", "workouts")}</span>
            </span>
            {s.trend.kgPerWeek != null && (
              <span>
                <span className="num ltr text-xl">{s.trend.kgPerWeek > 0 ? "+" : ""}{s.trend.kgPerWeek}</span> <span className="text-muted">{L(lang, 'ק"ג לשבוע', "kg/week")}</span>
              </span>
            )}
          </div>
        </div>
      </section>

      <section className="mt-5 grid grid-cols-2 gap-3">
        <Link href="/log" className="flex items-center gap-2 rounded-card bg-surface p-4 font-medium shadow-lift">
          <Search size={20} className="text-coral-strong" /> {L(lang, "חיפוש מזון", "Find food")}
        </Link>
        <Link href="/progress?log=weight" className="flex items-center gap-2 rounded-card bg-surface p-4 font-medium shadow-lift">
          <Scale size={20} className="text-coral-strong" /> {L(lang, "רישום משקל", "Log weight")}
        </Link>
      </section>
    </AppShell>
  );
}
