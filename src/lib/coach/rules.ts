// The coach's decision rules — pure functions of a Snapshot.
//
//   dailyPlan()       → what the home screen shows right now: greeting,
//                        today's tasks and ONE focus recommendation.
//   evaluateNudges()  → proactive messages that are due at this moment
//                        (time windows in the user's own timezone), each
//                        with a dedupe key so it's delivered at most once.
//
// Tone rules from the product brief: friendly, at eye level, never
// blaming, no shame around food/weight, explain the "why". Hebrew phrasing
// avoids gendered verbs where possible ("כדאי", "אפשר", "נשאר לך").
import type { Snapshot } from "./snapshot";
import type { Suggestion } from "./suggest";
import { addDays, hebrewDayPart, hmToMinutes, weekStart } from "../time";

export interface Task {
  kind: "log" | "protein" | "workout" | "weigh" | "water";
  title: string;
  done: boolean;
  progress: number | null; // 0..1
  detail: string | null;
  href: string;
}

export interface Focus {
  kind: "approval" | "recovery" | "protein" | "over" | "workout" | "weigh" | "checkin" | "streak" | "start" | "done";
  title: string;
  body: string;
  cta: { label: string; href: string } | null;
  suggestions?: Suggestion[];
  /** Says explicitly that the suggestions are for the next meal only, with today's remaining totals. */
  suggestionNote?: string;
}

export interface Extras {
  suggestions: Suggestion[];
  suggestionContext: { mealCalories: number; remainingCalories: number; remainingProtein: number } | null;
  pendingApproval: boolean;
  checkinDoneThisWeek: boolean;
}

const L = (s: Snapshot, he: string, en: string) => (s.locale === "he" ? he : en);

export function isTrainingDay(s: Snapshot): boolean {
  if (s.workoutToday) return true;
  const planned = s.trainingDaysPerWeek;
  if (!planned || planned <= 0) return false;
  if (s.workoutsThisWeek >= planned) return false;
  const gap = Math.max(1, Math.round(7 / planned));
  if (!s.lastWorkoutDate) return true;
  const since = Math.round((Date.parse(s.today) - Date.parse(s.lastWorkoutDate)) / 86_400_000);
  // Also: if the remaining days of the week are just enough, today counts.
  const daysLeft = 7 - ((s.weekday + 7) % 7); // incl. today, week starts Sunday
  const needed = planned - s.workoutsThisWeek;
  return since >= gap || needed >= daysLeft;
}

function workoutName(s: Snapshot) {
  return s.nextDay?.name ?? L(s, "אימון", "workout");
}

export function greeting(s: Snapshot): string {
  const part = hebrewDayPart(s.minutes);
  const name = s.name ? ` ${s.name}` : "";
  const he = { morning: "בוקר טוב", noon: "צהריים טובים", afternoon: "אחר צהריים טובים", evening: "ערב טוב", night: "לילה טוב" }[part];
  const en = { morning: "Good morning", noon: "Good afternoon", afternoon: "Good afternoon", evening: "Good evening", night: "Good evening" }[part];
  return L(s, `${he}${name}`, `${en}${name}`);
}

export function dailyPlan(s: Snapshot, x: Extras): { greeting: string; tasks: Task[]; focus: Focus } {
  const t = s.target;
  const tasks: Task[] = [];

  tasks.push({
    kind: "log",
    title: L(s, "לתעד את הארוחות של היום", "Log today's meals"),
    done: s.todayMeals >= 3 || (!!t && s.todayTotals.calories >= t.calories_kcal * 0.8),
    progress: Math.min(1, s.todayMeals / 3),
    detail: s.todayMeals ? L(s, `${s.todayMeals} נרשמו`, `${s.todayMeals} logged`) : null,
    href: "/log",
  });

  if (t) {
    tasks.push({
      kind: "protein",
      title: L(s, `להגיע ל-${t.protein_g} גרם חלבון`, `Reach ${t.protein_g} g protein`),
      done: s.todayTotals.protein >= t.protein_g * 0.95,
      progress: Math.min(1, s.todayTotals.protein / Math.max(1, t.protein_g)),
      detail: L(s, `${s.todayTotals.protein} מתוך ${t.protein_g}`, `${s.todayTotals.protein} of ${t.protein_g}`),
      href: "/nutrition",
    });
  }

  if (isTrainingDay(s)) {
    tasks.push({
      kind: "workout",
      title: s.workoutToday ? L(s, "אימון היום", "Today's workout") : L(s, `אימון: ${workoutName(s)}`, `Workout: ${workoutName(s)}`),
      done: s.workoutToday,
      progress: null,
      detail: s.trainingDaysPerWeek ? L(s, `${s.workoutsThisWeek} מתוך ${s.trainingDaysPerWeek} השבוע`, `${s.workoutsThisWeek} of ${s.trainingDaysPerWeek} this week`) : null,
      href: s.nextDay ? `/workout/session?day=${s.nextDay.id}` : "/workout",
    });
  }

  const weighDue = s.trend.daysSinceWeighIn == null || s.trend.daysSinceWeighIn >= 6;
  if (weighDue || s.trend.daysSinceWeighIn === 0) {
    tasks.push({
      kind: "weigh",
      title: L(s, "שקילת בוקר", "Morning weigh-in"),
      done: s.trend.daysSinceWeighIn === 0,
      progress: null,
      detail: s.trend.daysSinceWeighIn != null && s.trend.daysSinceWeighIn > 0 ? L(s, `לפני ${s.trend.daysSinceWeighIn} ימים`, `${s.trend.daysSinceWeighIn} days ago`) : null,
      href: "/progress?log=weight",
    });
  }

  if (tasks.length < 4) {
    const water = s.habitsToday?.water_ml ?? 0;
    tasks.push({
      kind: "water",
      title: L(s, `לשתות ${(s.waterGoalMl / 1000).toLocaleString("he-IL")} ליטר מים`, `Drink ${(s.waterGoalMl / 1000).toFixed(1)} L water`),
      done: water >= s.waterGoalMl,
      progress: Math.min(1, water / Math.max(1, s.waterGoalMl)),
      detail: L(s, `${(water / 1000).toFixed(1)} ל׳`, `${(water / 1000).toFixed(1)} L`),
      href: "/nutrition#water",
    });
  }

  return { greeting: greeting(s), tasks: tasks.slice(0, 4), focus: pickFocus(s, x) };
}

function pickFocus(s: Snapshot, x: Extras): Focus {
  const t = s.target;
  if (x.pendingApproval) {
    return {
      kind: "approval",
      title: L(s, "יש לי הצעה לעדכון היעדים", "I have a suggestion for your targets"),
      body: L(s, "הכנתי הצעה על בסיס הנתונים של השבועות האחרונים. שום דבר לא ישתנה בלי האישור שלך.", "Based on your recent data. Nothing changes without your approval."),
      cta: { label: L(s, "לצפייה בהצעה", "Review"), href: "/coach/checkin" },
    };
  }
  if (s.consecutiveTrainingDays >= 4) {
    return {
      kind: "recovery",
      title: L(s, "כדאי לשקול יום מנוחה", "Consider a rest day"),
      body: L(
        s,
        `התאמנת ${s.consecutiveTrainingDays} ימים ברצף. התאוששות היא חלק מהאימון — יום קל או הליכה יעזרו לגוף להתקדם.`,
        `You've trained ${s.consecutiveTrainingDays} days in a row. Recovery is part of training — an easy day or a walk helps you progress.`
      ),
      cta: { label: L(s, "מצב ההתאוששות", "Recovery status"), href: "/workout#recovery" },
    };
  }
  if (t) {
    const proteinLeft = Math.max(0, Math.round(t.protein_g - s.todayTotals.protein));
    const calLeft = Math.round(t.calories_kcal - s.todayTotals.calories);
    const expected = Math.max(0, Math.min(1, (s.minutes - 7 * 60) / (13 * 60)));
    const ratio = s.todayTotals.protein / Math.max(1, t.protein_g);
    if (s.minutes >= 12 * 60 && ratio < expected - 0.25 && proteinLeft >= 20 && calLeft > 150) {
      return {
        kind: "protein",
        title: L(s, `נשארו ${proteinLeft} גרם חלבון`, `${proteinLeft} g protein to go`),
        body: L(
          s,
          `יש לך עוד כ-${calLeft} קלוריות להיום. ארוחה עשירה בחלבון עכשיו תקרב אותך ליעד בלי לחרוג.`,
          `You have about ${calLeft} kcal left today. A protein-rich meal now gets you there without going over.`
        ),
        cta: { label: L(s, "צלם ארוחה", "Snap a meal"), href: "/log/photo" },
        suggestions: x.suggestions,
        suggestionNote: x.suggestionContext
          ? L(
              s,
              `הצעה לארוחה הבאה בלבד (כ-${x.suggestionContext.mealCalories} קלוריות), לא תפריט ליום. נותרו היום ${x.suggestionContext.remainingCalories} קלוריות ו-${x.suggestionContext.remainingProtein} גרם חלבון.`,
              `An idea for your next meal only (about ${x.suggestionContext.mealCalories} kcal), not a full-day menu. Left today: ${x.suggestionContext.remainingCalories} kcal and ${x.suggestionContext.remainingProtein} g protein.`
            )
          : undefined,
      };
    }
    if (calLeft < -150) {
      return {
        kind: "over",
        title: L(s, "היום יצא מעל היעד", "A bit over today"),
        body: L(
          s,
          "זה קורה, ויום אחד לא משנה את התמונה. מה שחשוב הוא הממוצע השבועי — מחר ממשיכים כרגיל, בלי לפצות.",
          "It happens — one day doesn't change the picture. The weekly average is what matters; tomorrow, back to normal, no compensating."
        ),
        cta: null,
      };
    }
  }
  if (isTrainingDay(s) && !s.workoutToday) {
    return {
      kind: "workout",
      title: L(s, `היום: ${workoutName(s)}`, `Today: ${workoutName(s)}`),
      body: s.nextDay
        ? L(s, `${s.nextDay.exercises.length} תרגילים, עם המשקלים מהאימון הקודם מוכנים מראש.`, `${s.nextDay.exercises.length} exercises, with last session's weights pre-filled.`)
        : L(s, "עוד לא נבחרה תוכנית אימונים — אפשר לבחור תוכנית מוכנה בלחיצה.", "No plan yet — pick a ready-made plan in one tap."),
      cta: { label: L(s, "להתחיל אימון", "Start workout"), href: s.nextDay ? `/workout/session?day=${s.nextDay.id}` : "/workout/plans" },
    };
  }
  if (s.trend.daysSinceWeighIn == null || s.trend.daysSinceWeighIn >= 7) {
    return {
      kind: "weigh",
      title: L(s, "זמן לשקילה", "Time to weigh in"),
      body: L(s, "שקילה אחת בשבוע לפחות (עדיף בבוקר, לפני אוכל) מאפשרת לי לחשב מגמה אמינה.", "At least one weigh-in a week (mornings, before eating) lets me compute a reliable trend."),
      cta: { label: L(s, "רישום משקל", "Log weight"), href: "/progress?log=weight" },
    };
  }
  if ((s.weekday === 5 || s.weekday === 6) && !x.checkinDoneThisWeek) {
    return {
      kind: "checkin",
      title: L(s, "הבדיקה השבועית מחכה", "Weekly check-in is ready"),
      body: L(s, "שתי דקות: נראה יחד מה עבד השבוע, ואם כדאי לשנות משהו.", "Two minutes: what worked this week, and whether anything should change."),
      cta: { label: L(s, "לבדיקה השבועית", "Open check-in"), href: "/coach/checkin" },
    };
  }
  if (t && s.todayTotals.protein >= t.protein_g * 0.95) {
    return {
      kind: "done",
      title: L(s, "יעד החלבון הושלם", "Protein goal reached"),
      body: L(s, "עבודה טובה. מכאן נשאר רק להקשיב לרעב ולסיים את היום בנוחות.", "Nice work. From here, eat to hunger and finish the day comfortably."),
      cta: null,
    };
  }
  if (s.loggedDays7 >= 5) {
    return {
      kind: "streak",
      title: L(s, `${s.loggedDays7} ימי תיעוד השבוע`, `${s.loggedDays7} logged days this week`),
      body: L(s, "ככה בדיוק נבנית תמונה אמינה. ככל שהנתונים מלאים יותר, ההמלצות שלי מדויקות יותר.", "That's how a reliable picture is built. The fuller the data, the sharper my advice."),
      cta: null,
    };
  }
  return {
    kind: "start",
    title: L(s, "מתחילים מהארוחה הבאה", "Start with your next meal"),
    body: L(s, "צילום של הצלחת מספיק. אזהה את הרכיבים, אחשב ערכים, ואתה רק מאשר.", "A photo of your plate is enough. I'll identify the items and compute the values — you just confirm."),
    cta: { label: L(s, "צלם ארוחה", "Snap a meal"), href: "/log/photo" },
  };
}

// ── Proactive nudges ─────────────────────────────────────────────────────

export interface CoachEvent {
  kind: "morning" | "evening" | "nudge" | "weekly" | "accountability";
  category: "general" | "nutrition" | "workout" | "checkin" | "water" | "weigh";
  priority: number; // higher wins when the daily cap is reached
  dedupeKey: string;
  title: string;
  body: string;
  url: string;
  data: Record<string, unknown>;
}

function within(s: Snapshot, startMin: number, lengthMin: number) {
  return s.minutes >= startMin && s.minutes < startMin + lengthMin;
}

export function evaluateNudges(s: Snapshot, x: Extras): CoachEvent[] {
  const out: CoachEvent[] = [];
  const t = s.target;
  const morning = hmToMinutes(s.settings.morning_time, 8 * 60);
  const evening = hmToMinutes(s.settings.evening_time, 21 * 60);
  const wk = weekStart(s.today);

  // Morning brief — opens the day.
  if (within(s, morning, 180)) {
    const trainingToday = isTrainingDay(s) && !s.workoutToday;
    const parts = [
      trainingToday ? L(s, `היום מתוכנן לך ${workoutName(s)}.`, `${workoutName(s)} is planned today.`) : L(s, "היום יום מנוחה מאימונים.", "No workout planned today."),
      t ? L(s, `היעד: ${t.calories_kcal} קלוריות ו-${t.protein_g} גרם חלבון.`, `Target: ${t.calories_kcal} kcal and ${t.protein_g} g protein.`) : "",
    ];
    const plan = dailyPlan(s, x);
    if (plan.focus.kind !== "start" && plan.focus.kind !== "streak") parts.push(plan.focus.title + ".");
    out.push({
      kind: "morning",
      category: "general",
      priority: 3,
      dedupeKey: `morning:${s.today}`,
      title: greeting(s),
      body: parts.filter(Boolean).join(" "),
      url: "/",
      data: { trainingToday, target: t ? { kcal: t.calories_kcal, protein: t.protein_g } : null },
    });
  }

  // Nothing logged by early afternoon, for someone who usually logs.
  if (s.minutes >= 13 * 60 + 30 && s.minutes < 16 * 60 && s.todayMeals === 0 && s.loggedDays7 >= 3) {
    out.push({
      kind: "nudge",
      category: "nutrition",
      priority: 2,
      dedupeKey: `nolog:${s.today}`,
      title: L(s, "איך הולך היום?", "How's today going?"),
      body: L(s, "עוד לא נרשמו ארוחות היום. צילום מהיר של הארוחה הבאה לוקח כמה שניות.", "No meals logged yet today. A quick photo of your next meal takes seconds."),
      url: "/log/photo",
      data: {},
    });
  }

  // Protein gap in the afternoon/evening.
  if (t && s.minutes >= 15 * 60 && s.minutes < 20 * 60 + 30 && s.todayMeals > 0) {
    const pLeft = Math.round(t.protein_g - s.todayTotals.protein);
    const cLeft = Math.round(t.calories_kcal - s.todayTotals.calories);
    if (s.todayTotals.protein < t.protein_g * 0.55 && pLeft >= 25 && cLeft >= 250) {
      const idea = x.suggestions[0];
      out.push({
        kind: "nudge",
        category: "nutrition",
        priority: 4,
        dedupeKey: `protein:${s.today}`,
        title: L(s, `נשארו ${pLeft} גרם חלבון`, `${pLeft} g protein to go`),
        body:
          L(s, `יש לך כ-${cLeft} קלוריות פנויות. כדאי לבחור עכשיו ארוחה עשירה בחלבון.`, `About ${cLeft} kcal left. A protein-rich meal now would help.`) +
          (idea ? L(s, ` למשל: ${idea.name} (${idea.macros.protein} גרם חלבון, ${idea.macros.calories} קלוריות).`, ` E.g. ${idea.name} (${idea.macros.protein} g protein, ${idea.macros.calories} kcal).`) : ""),
        url: "/nutrition",
        data: { proteinLeft: pLeft, caloriesLeft: cLeft, idea: idea?.key ?? null },
      });
    }
  }

  // Training day, workout not done yet.
  if (isTrainingDay(s) && !s.workoutToday && within(s, 16 * 60, 150)) {
    out.push({
      kind: "nudge",
      category: "workout",
      priority: 3,
      dedupeKey: `workout:${s.today}`,
      title: L(s, `${workoutName(s)} מחכה לך`, `${workoutName(s)} is waiting`),
      body: s.nextDay
        ? L(s, `${s.nextDay.exercises.length} תרגילים, המשקלים מהפעם הקודמת כבר מוכנים. אפשר להתחיל בלחיצה אחת.`, `${s.nextDay.exercises.length} exercises with last time's weights ready. Start in one tap.`)
        : L(s, "אפשר להתחיל אימון בלחיצה אחת.", "Start a workout in one tap."),
      url: s.nextDay ? `/workout/session?day=${s.nextDay.id}` : "/workout",
      data: { planDay: s.nextDay?.id ?? null },
    });
  }

  // Water reminder: only for someone already logging water today, mid-afternoon, under half the goal.
  const waterNow = s.habitsToday?.water_ml;
  if (waterNow != null && waterNow > 0 && waterNow < s.waterGoalMl / 2 && within(s, 16 * 60, 90)) {
    out.push({
      kind: "nudge",
      category: "water",
      priority: 1,
      dedupeKey: `water:${s.today}`,
      title: L(s, "כוס מים?", "Glass of water?"),
      body: L(s, `שתית עד עכשיו ${waterNow} מ"ל מתוך ${s.waterGoalMl}. כוס עכשיו ועוד אחת עם הארוחה הבאה יקרבו אותך ליעד.`, `${waterNow} of ${s.waterGoalMl} ml so far. A glass now and one with your next meal gets you there.`),
      url: "/",
      data: { waterMl: waterNow },
    });
  }

  // Weigh-in reminder (mornings, at most weekly).
  if ((s.trend.daysSinceWeighIn == null || s.trend.daysSinceWeighIn >= 7) && within(s, morning, 150)) {
    out.push({
      kind: "nudge",
      category: "weigh",
      priority: 1,
      dedupeKey: `weigh:${wk}`,
      title: L(s, "שקילת בוקר?", "Morning weigh-in?"),
      body: L(s, "שקילה אחת עכשיו, לפני אוכל, עוזרת לי לעקוב אחרי המגמה. לא צריך יותר מזה.", "One weigh-in now, before eating, keeps the trend accurate. That's all."),
      url: "/progress?log=weight",
      data: { daysSince: s.trend.daysSinceWeighIn },
    });
  }

  // Accountability: from Thursday, the week's workouts are falling short.
  const planned = s.trainingDaysPerWeek;
  if (planned && s.weekday >= 4 && within(s, 10 * 60, 9 * 60)) {
    const daysLeft = 7 - s.weekday; // incl. today
    if (s.workoutsThisWeek + daysLeft < planned) {
      out.push({
        kind: "accountability",
        category: "workout",
        priority: 2,
        dedupeKey: `accountability:${wk}`,
        title: L(s, "רגע על השבוע", "About this week"),
        body: L(
          s,
          `ראיתי שהשבוע יצאו ${s.workoutsThisWeek} אימונים מתוך ${planned} שתכננו. מה הפריע? אם השגרה עמוסה, אפשר להתאים את התוכנית כך שתתאים לך באמת.`,
          `This week you've done ${s.workoutsThisWeek} of ${planned} planned workouts. What got in the way? If life is busy, we can adjust the plan to fit.`
        ),
        url: "/coach",
        data: { done: s.workoutsThisWeek, planned },
      });
    }
  }

  // Weekly check-in invitation (Friday mornings).
  if (s.weekday === 5 && !x.checkinDoneThisWeek && within(s, morning + 60, 240)) {
    out.push({
      kind: "weekly",
      category: "checkin",
      priority: 3,
      dedupeKey: `checkin:${wk}`,
      title: L(s, "הבדיקה השבועית", "Weekly check-in"),
      body: L(s, "שתי דקות: מה קרה השבוע, האם הקצב מתאים, והאם כדאי לשנות משהו.", "Two minutes: what happened this week, whether the pace fits, and if anything should change."),
      url: "/coach/checkin",
      data: {},
    });
  }

  // Evening summary — only when there's something to summarise.
  if (within(s, evening, 120) && s.todayMeals > 0) {
    const pieces: string[] = [];
    if (t) {
      pieces.push(L(s, `היום: ${s.todayTotals.calories} מתוך ${t.calories_kcal} קלוריות, ${s.todayTotals.protein} מתוך ${t.protein_g} גרם חלבון.`, `Today: ${s.todayTotals.calories} of ${t.calories_kcal} kcal, ${s.todayTotals.protein} of ${t.protein_g} g protein.`));
      if (s.todayTotals.protein >= t.protein_g * 0.9) pieces.push(L(s, "יעד החלבון הושג — כל הכבוד.", "Protein goal hit — well done."));
      else pieces.push(L(s, "החלבון יצא קצת נמוך; מחר כדאי להתחיל עם ארוחת בוקר עשירה בחלבון.", "Protein ran a bit low; tomorrow, start with a protein-rich breakfast."));
    } else pieces.push(L(s, `נרשמו היום ${s.todayMeals} ארוחות.`, `${s.todayMeals} meals logged today.`));
    if (s.workoutToday) pieces.push(L(s, "וגם אימון — יום מלא.", "Plus a workout — a full day."));
    const tomorrowTraining = s.plan && !s.workoutToday ? null : s.nextDay;
    if (tomorrowTraining) pieces.push(L(s, `מחר: ${tomorrowTraining.name}.`, `Tomorrow: ${tomorrowTraining.name}.`));
    out.push({
      kind: "evening",
      category: "general",
      priority: 2,
      dedupeKey: `evening:${s.today}`,
      title: L(s, "סיכום היום", "Today's summary"),
      body: pieces.join(" "),
      url: "/nutrition",
      data: { totals: s.todayTotals, tomorrow: addDays(s.today, 1) },
    });
  }

  return out.sort((a, b) => b.priority - a.priority);
}
