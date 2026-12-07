import { applyDayOverride, getDayOverride } from "@/lib/repo/day-target";
import DayTargetControl from "@/components/food/DayTargetControl";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Copy, Plus } from "lucide-react";
import { requirePageViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { getActiveNutritionTarget, getOrCreateSettings } from "@/lib/db";
import { getDiary, totalsOf, type DiaryMeal } from "@/lib/repo/meals";
import { getFoodsByIds } from "@/lib/repo/foods";
import { getHabits, unreadCount } from "@/lib/repo/coach";
import { COMBO_FOOD_IDS, nextMealTarget, suggestMeals } from "@/lib/coach/suggest";
import { addDays, isValidDateStr, localMinutes, todayLocal } from "@/lib/time";
import { defaultSlotFor } from "@/lib/repo/meals";
import { L, fmtDate } from "@/lib/i18n-inline";
import AppShell, { PageHeader } from "@/components/AppShell";
import DiaryMealCard from "@/components/food/DiaryMealCard";
import CopyDayButton from "@/components/food/CopyDayButton";
import WaterQuick from "@/components/home/WaterQuick";
import { SLOT_LABEL, type Slot } from "@/components/food/types";
import { Pilot } from "@/components/ui/Pilot";

export const runtime = "edge";

const SLOTS: Slot[] = ["breakfast", "lunch", "dinner", "snack"];

export default async function NutritionPage({ searchParams }: { searchParams: { date?: string; only?: string } }) {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  const db = getDb();
  const today = todayLocal(viewer.tz);
  const date = isValidDateStr(searchParams.date) && searchParams.date <= today ? searchParams.date : today;
  const isToday = date === today;

  const [meals, baseTarget, dayOverride, habits, settings, unread] = await Promise.all([
    getDiary(db, viewer.userId, date),
    getActiveNutritionTarget(db, viewer.userId),
    getDayOverride(db, viewer.userId, date),
    getHabits(db, viewer.userId, date, date),
    getOrCreateSettings(db, viewer.userId),
    unreadCount(db, viewer.userId),
  ]);
  const target = applyDayOverride(baseTarget, dayOverride);
  const totals = totalsOf(meals);
  // Task 2.5: photo estimates stay IN the totals; they're identified and can be filtered in the list.
  const photoKcal = Math.round(meals.filter((m) => m.source === "PHOTO_AI").reduce((a, m) => a + m.items.reduce((b, i) => b + i.calories_kcal, 0), 0));
  const onlyPhoto = searchParams.only === "photo";
  const bySlot = new Map<Slot, DiaryMeal[]>(SLOTS.map((s) => [s, []]));
  for (const m of meals) bySlot.get((m.meal_slot as Slot) ?? "snack")!.push(m);

  let suggestions: ReturnType<typeof suggestMeals> = [];
  if (isToday && target && target.calories_kcal - totals.calories > 150) {
    const foods = await getFoodsByIds(db, viewer.userId, COMBO_FOOD_IDS);
    suggestions = suggestMeals(
      foods,
      { calories: target.calories_kcal - totals.calories, protein: target.protein_g - totals.protein },
      defaultSlotFor(localMinutes(new Date(), viewer.tz)),
      viewer.profile.dietary_prefs,
      viewer.profile.allergies,
      lang,
      2,
      nextMealTarget(target.calories_kcal - totals.calories, localMinutes(new Date(), viewer.tz))
    );
  }

  const macro = (label: string, eaten: number, tgt: number | undefined, color: string, unit = "g") => {
    const left = tgt != null ? Math.round(tgt - eaten) : null;
    return (
      <div className="text-center">
        <div className={`num ltr text-[30px] ${color}`}>{Math.round(eaten)}</div>
        <div className="text-[11px] text-muted ltr">{tgt != null ? `/ ${tgt}${unit}` : ""}</div>
        <div className="mt-0.5 text-xs font-medium">{label}</div>
        {left != null && <div className={`text-[11px] ${left < 0 ? "text-bad" : "text-muted"}`}>{left >= 0 ? L(lang, `נותרו ${left}`, `${left} left`) : L(lang, `${-left} מעל`, `${-left} over`)}</div>}
      </div>
    );
  };

  return (
    <AppShell lang={lang} active="nutrition" unread={unread} fab={{ href: `/log/photo`, label: L(lang, "צלם ארוחה", "Snap meal"), icon: "camera" }}>
      <PageHeader title={L(lang, "תזונה", "Nutrition")} />

      <nav className="mb-4 flex items-center justify-between rounded-pill bg-surface p-1 shadow-lift" aria-label={L(lang, "בחירת יום", "Choose day")}>
        <Link href={`/nutrition?date=${addDays(date, -1)}`} aria-label={L(lang, "היום הקודם", "Previous day")} className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2">
          <ChevronRight size={20} className="ltr:rotate-180" />
        </Link>
        <div className="text-center">
          <div className="text-sm font-semibold">{isToday ? L(lang, "היום", "Today") : date === addDays(today, -1) ? L(lang, "אתמול", "Yesterday") : fmtDate(date, lang, { weekday: "long" })}</div>
          <div className="text-xs text-muted">{fmtDate(date, lang, { day: "numeric", month: "long" })}</div>
        </div>
        {isToday ? (
          <span className="h-10 w-10" />
        ) : (
          <Link href={`/nutrition?date=${addDays(date, 1)}`} aria-label={L(lang, "היום הבא", "Next day")} className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2">
            <ChevronLeft size={20} className="ltr:rotate-180" />
          </Link>
        )}
      </nav>

      <section className="rounded-card bg-surface p-4 shadow-lift" aria-label={L(lang, "צריכה יומית", "Daily intake")}>
        {target && (
          <div className="mb-4">
            <div className="mb-1.5 flex items-baseline justify-between">
              <span className="text-sm font-medium">{L(lang, "קלוריות", "Calories")}</span>
              <span className="text-sm text-muted ltr">
                <span className="font-semibold text-ink">{totals.calories}</span> / {target.calories_kcal}
              </span>
            </div>
            <div className="h-3 overflow-hidden rounded-pill bg-coral-soft" dir="ltr">
              <div className={`h-full rounded-pill ${totals.calories > target.calories_kcal ? "bg-bad" : "bg-coral"}`} style={{ width: `${Math.min(100, (totals.calories / target.calories_kcal) * 100)}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-muted">
              {totals.calories <= target.calories_kcal
                ? L(lang, `נותרו ${target.calories_kcal - totals.calories} קלוריות`, `${target.calories_kcal - totals.calories} kcal left`)
                : L(lang, `${totals.calories - target.calories_kcal} מעל היעד — מסתכלים על הממוצע השבועי`, `${totals.calories - target.calories_kcal} over — the weekly average is what counts`)}
            </p>
          </div>
        )}
        {isToday && baseTarget && <DayTargetControl lang={lang} base={baseTarget.calories_kcal} current={dayOverride?.calories_kcal ?? null} />}
        {photoKcal > 0 && (
          <p className="mt-2 text-xs text-muted" data-testid="photo-estimate-summary">
            {L(lang, `כולל ${photoKcal} קלוריות מהערכת תמונה.`, `Includes ${photoKcal} kcal from photo estimates.`)}{" "}
            <Link href={onlyPhoto ? `/nutrition?date=${date}` : `/nutrition?date=${date}&only=photo`} className="font-medium text-coral-strong underline">
              {onlyPhoto ? L(lang, "הצגת כל הארוחות", "Show all meals") : L(lang, "הצגת הערכות התמונה בלבד", "Show photo estimates only")}
            </Link>
          </p>
        )}
        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3">
          {macro(L(lang, "חלבון", "Protein"), totals.protein, target?.protein_g, "text-protein")}
          {macro(L(lang, "פחמימות", "Carbs"), totals.carbs, target?.carbs_g, "text-carbs")}
          {macro(L(lang, "שומן", "Fat"), totals.fat, target?.fat_g, "text-fat")}
        </div>
      </section>

      {SLOTS.map((slot) => {
        const list = bySlot.get(slot)!.filter((m) => !onlyPhoto || m.source === "PHOTO_AI");
        const kcal = Math.round(list.reduce((a, m) => a + m.items.reduce((b, i) => b + i.calories_kcal, 0), 0));
        return (
          <section key={slot} className="mt-6" aria-label={SLOT_LABEL[slot][lang]}>
            <div className="mb-2 flex items-center justify-between px-1">
              <h2 className="text-[17px] font-bold">
                {SLOT_LABEL[slot][lang]} {kcal > 0 && <span className="text-sm font-normal text-muted ltr">· {kcal} kcal</span>}
              </h2>
              <Link href={`/log?slot=${slot}&date=${date}`} aria-label={L(lang, `הוספה ל${SLOT_LABEL[slot].he}`, `Add to ${SLOT_LABEL[slot].en}`)} className="grid h-9 w-9 place-items-center rounded-full bg-surface text-coral-strong shadow-lift">
                <Plus size={18} />
              </Link>
            </div>
            {list.length === 0 ? (
              <Link href={`/log?slot=${slot}&date=${date}`} className="flex h-14 items-center justify-center gap-2 rounded-card border border-dashed border-line text-sm text-muted">
                <Plus size={16} /> {L(lang, `הוספת ${SLOT_LABEL[slot].he}`, `Add ${SLOT_LABEL[slot].en.toLowerCase()}`)}
              </Link>
            ) : (
              <div className="space-y-2.5">
                {list.map((m) => (
                  <DiaryMealCard key={m.id} lang={lang} meal={m} isToday={isToday} />
                ))}
              </div>
            )}
          </section>
        );
      })}

      {meals.length === 0 && (
        <div className="mt-6">
          <CopyDayButton lang={lang} fromDate={addDays(date, -1)} toDate={date} />
        </div>
      )}

      {isToday && <WaterQuick lang={lang} water={habits[0]?.water_ml ?? 0} goal={(settings as unknown as { water_goal_ml?: number }).water_goal_ml ?? 2500} />}

      {suggestions.length > 0 && (
        <section className="mt-6 rounded-card bg-sage-soft p-4" aria-label={L(lang, "הצעות לארוחה", "Meal ideas")}>
          <div className="mb-2 flex items-center gap-2">
            <Pilot size={30} />
            <h2 className="font-bold">{L(lang, `נותרו ${target!.calories_kcal - totals.calories} קלוריות ו-${Math.max(0, target!.protein_g - totals.protein)} גרם חלבון`, `${target!.calories_kcal - totals.calories} kcal and ${Math.max(0, target!.protein_g - totals.protein)} g protein left`)}</h2>
          </div>
          <p className="mb-3 text-sm text-ink/75">{L(lang, `שתי הצעות לארוחה הבאה בלבד (כ-${nextMealTarget(target!.calories_kcal - totals.calories, localMinutes(new Date(), viewer.tz))} קלוריות), לא תפריט ליום:`, "Two ideas for your next meal only, not a full-day menu:")}</p>
          <ul className="space-y-2">
            {suggestions.map((s) => (
              <li key={s.key} className="rounded-[14px] bg-surface p-3">
                <div className="font-medium">{s.name}</div>
                <div className="mt-1 flex gap-3 text-xs">
                  <span className="ltr font-semibold">{s.macros.calories} kcal</span>
                  <span className="ltr text-protein">{s.macros.protein}g P</span>
                  <span className="ltr text-carbs">{s.macros.carbs}g C</span>
                  <span className="ltr text-fat">{s.macros.fat}g F</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!isToday && meals.length > 0 && (
        <div className="mt-6">
          <CopyDayButton lang={lang} fromDate={date} toDate={today} label={L(lang, "העתק את היום הזה להיום", "Copy this day to today")} icon={<Copy size={16} />} />
        </div>
      )}
    </AppShell>
  );
}
