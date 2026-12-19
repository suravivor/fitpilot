// Ready-made training plans built from the global exercise library
// (migrations 0003 + 0005). Rep ranges and rest times follow common
// hypertrophy/strength programming defaults; users can edit after copying.

export interface TemplateExercise {
  exerciseId: string;
  sets: number;
  repMin: number;
  repMax: number;
  rest: number;
}

export interface PlanTemplate {
  key: string;
  name: { he: string; en: string };
  description: { he: string; en: string };
  daysPerWeek: number;
  equipment: "gym" | "home" | "bodyweight";
  level: "beginner" | "intermediate";
  days: Array<{ name: { he: string; en: string }; exercises: TemplateExercise[] }>;
}

const ex = (exerciseId: string, sets: number, repMin: number, repMax: number, rest = 90): TemplateExercise => ({
  exerciseId,
  sets,
  repMin,
  repMax,
  rest,
});

export const PLAN_TEMPLATES: PlanTemplate[] = [
  {
    key: "full_body_3",
    name: { he: "גוף מלא · 3 אימונים", en: "Full body · 3 days" },
    description: {
      he: "שלושה אימוני גוף מלא בשבוע. מתאים למתחילים ולמי שרוצה שגרה פשוטה ויעילה.",
      en: "Three full-body sessions a week. Simple and effective for beginners.",
    },
    daysPerWeek: 3,
    equipment: "gym",
    level: "beginner",
    days: [
      {
        name: { he: "גוף מלא A", en: "Full body A" },
        exercises: [ex("ex_squat", 3, 6, 10, 150), ex("ex_bench_press", 3, 6, 10, 150), ex("ex_barbell_row", 3, 8, 12, 120), ex("ex_lateral_raise", 2, 12, 15, 60), ex("ex_plank", 2, 30, 60, 60)],
      },
      {
        name: { he: "גוף מלא B", en: "Full body B" },
        exercises: [ex("ex_rdl", 3, 8, 10, 150), ex("ex_overhead_press", 3, 6, 10, 120), ex("ex_lat_pulldown", 3, 8, 12, 90), ex("ex_leg_press", 2, 10, 15, 90), ex("ex_bicep_curl", 2, 10, 15, 60)],
      },
      {
        name: { he: "גוף מלא C", en: "Full body C" },
        exercises: [ex("ex_goblet_squat", 3, 8, 12, 120), ex("ex_incline_db_press", 3, 8, 12, 120), ex("ex_seated_row", 3, 10, 12, 90), ex("ex_hip_thrust", 3, 8, 12, 90), ex("ex_tricep_pushdown", 2, 10, 15, 60)],
      },
    ],
  },
  {
    key: "upper_lower_4",
    name: { he: "עליון / תחתון · 4 אימונים", en: "Upper / Lower · 4 days" },
    description: {
      he: "חלוקה קלאסית לפלג גוף עליון ותחתון, כל אחד פעמיים בשבוע. מתאים לרמה בינונית.",
      en: "Classic upper/lower split, each twice a week. For intermediates.",
    },
    daysPerWeek: 4,
    equipment: "gym",
    level: "intermediate",
    days: [
      {
        name: { he: "עליון 1", en: "Upper 1" },
        exercises: [ex("ex_bench_press", 4, 5, 8, 150), ex("ex_barbell_row", 4, 6, 10, 120), ex("ex_overhead_press", 3, 6, 10, 120), ex("ex_lat_pulldown", 3, 8, 12, 90), ex("ex_bicep_curl", 2, 10, 15, 60), ex("ex_tricep_pushdown", 2, 10, 15, 60)],
      },
      {
        name: { he: "תחתון 1", en: "Lower 1" },
        exercises: [ex("ex_squat", 4, 5, 8, 180), ex("ex_rdl", 3, 8, 10, 150), ex("ex_leg_press", 3, 10, 12, 120), ex("ex_leg_curl", 3, 10, 15, 60), ex("ex_calf_raise", 3, 10, 15, 60)],
      },
      {
        name: { he: "עליון 2", en: "Upper 2" },
        exercises: [ex("ex_incline_db_press", 4, 8, 12, 120), ex("ex_pullup", 4, 6, 10, 120), ex("ex_db_shoulder_press", 3, 8, 12, 90), ex("ex_seated_row", 3, 10, 12, 90), ex("ex_face_pull", 3, 12, 15, 60), ex("ex_hammer_curl", 2, 10, 15, 60)],
      },
      {
        name: { he: "תחתון 2", en: "Lower 2" },
        exercises: [ex("ex_deadlift", 3, 4, 6, 180), ex("ex_bulgarian_split", 3, 8, 12, 90), ex("ex_hip_thrust", 3, 8, 12, 90), ex("ex_leg_extension", 3, 10, 15, 60), ex("ex_hanging_leg_raise", 3, 8, 15, 60)],
      },
    ],
  },
  {
    // Raviv's A/B/C/D split (his own plan document, "תוכנית הדיאטה והאימון של רביב עד יוני 2026"): restored as a
    // template next to Upper/Lower — both stay available. Sets × reps as in that document; exercises from the global
    // library only (no migration). Where the library has no exact exercise, the closest one is used and named below.
    key: "abcd_4",
    name: { he: "A/B/C/D · 4 אימונים", en: "A/B/C/D · 4 days" },
    description: {
      he: "חלוקה ל-4: A חזה ויד אחורית · B גב ויד קדמית · C רגליים · D כתפיים ובטן. חימום 7 דקות הליכון, מנוחה 60–90 שניות. תחליפים מהספרייה: פרפר בכבלים במקום פרפר במכונה, פשיטת מרפקים מעל הראש במקום Skull Crushers, פולי עליון שני באחיזה צרה, ומשיכת פנים במקום פרפר הפוך.",
      en: "4-day split: A chest & triceps · B back & biceps · C legs · D shoulders & abs. 7-min treadmill warm-up, 60–90 s rest. Library substitutes: cable fly for machine fly, overhead triceps extension for skull crushers, a second lat pulldown with a close grip, face pull for reverse fly.",
    },
    daysPerWeek: 4,
    equipment: "gym",
    level: "intermediate",
    days: [
      {
        name: { he: "A · חזה ויד אחורית", en: "A · Chest & triceps" },
        exercises: [ex("ex_incline_db_press", 3, 8, 10, 90), ex("ex_cable_fly", 2, 12, 12, 60), ex("ex_bench_press", 3, 8, 10, 90), ex("ex_tricep_pushdown", 3, 12, 12, 60), ex("ex_overhead_tricep", 2, 12, 12, 60), ex("ex_crunch", 3, 15, 15, 60)],
      },
      {
        name: { he: "B · גב ויד קדמית", en: "B · Back & biceps" },
        exercises: [ex("ex_lat_pulldown", 3, 8, 10, 90), ex("ex_seated_row", 3, 10, 10, 90), ex("ex_lat_pulldown", 2, 12, 12, 60), ex("ex_face_pull", 2, 15, 15, 60), ex("ex_bicep_curl", 3, 10, 12, 60), ex("ex_hammer_curl", 2, 12, 12, 60)],
      },
      {
        name: { he: "C · רגליים", en: "C · Legs" },
        exercises: [ex("ex_leg_press", 3, 8, 10, 90), ex("ex_leg_curl", 3, 12, 12, 60), ex("ex_leg_extension", 3, 12, 12, 60), ex("ex_rdl", 3, 10, 10, 90), ex("ex_calf_raise", 3, 15, 15, 60), ex("ex_hanging_leg_raise", 2, 15, 15, 60)],
      },
      {
        name: { he: "D · כתפיים ובטן", en: "D · Shoulders & abs" },
        exercises: [ex("ex_db_shoulder_press", 3, 8, 10, 90), ex("ex_lateral_raise", 3, 12, 12, 60), ex("ex_face_pull", 3, 12, 12, 60), ex("ex_face_pull", 2, 15, 15, 60), ex("ex_crunch", 3, 15, 15, 60), ex("ex_hanging_leg_raise", 3, 15, 15, 60), ex("ex_plank", 3, 45, 45, 60)],
      },
    ],
  },
  {
    key: "ppl_3",
    name: { he: "דחיפה / משיכה / רגליים · 3 אימונים", en: "Push / Pull / Legs · 3 days" },
    description: {
      he: "כל קבוצת שרירים פעם בשבוע עם נפח גבוה יותר באימון. אפשר להריץ פעמיים בשבוע לשישה אימונים.",
      en: "Each muscle group once a week with more volume per session. Run it twice for 6 days.",
    },
    daysPerWeek: 3,
    equipment: "gym",
    level: "intermediate",
    days: [
      {
        name: { he: "דחיפה", en: "Push" },
        exercises: [ex("ex_bench_press", 4, 6, 10, 150), ex("ex_overhead_press", 3, 6, 10, 120), ex("ex_incline_db_press", 3, 8, 12, 90), ex("ex_lateral_raise", 3, 12, 15, 60), ex("ex_tricep_pushdown", 3, 10, 15, 60)],
      },
      {
        name: { he: "משיכה", en: "Pull" },
        exercises: [ex("ex_deadlift", 3, 4, 6, 180), ex("ex_pullup", 3, 6, 10, 120), ex("ex_barbell_row", 3, 8, 10, 120), ex("ex_face_pull", 3, 12, 15, 60), ex("ex_bicep_curl", 3, 10, 15, 60)],
      },
      {
        name: { he: "רגליים", en: "Legs" },
        exercises: [ex("ex_squat", 4, 6, 10, 180), ex("ex_rdl", 3, 8, 10, 150), ex("ex_leg_press", 3, 10, 15, 120), ex("ex_leg_curl", 3, 10, 15, 60), ex("ex_calf_raise", 3, 10, 15, 60)],
      },
    ],
  },
  {
    key: "home_db_3",
    name: { he: "בית עם משקולות יד · 3 אימונים", en: "Home dumbbells · 3 days" },
    description: {
      he: "לאימון בבית עם זוג משקולות וספסל או כיסא יציב.",
      en: "For home training with a pair of dumbbells and a bench or sturdy chair.",
    },
    daysPerWeek: 3,
    equipment: "home",
    level: "beginner",
    days: [
      {
        name: { he: "בית A", en: "Home A" },
        exercises: [ex("ex_goblet_squat", 3, 10, 15, 90), ex("ex_db_bench", 3, 8, 12, 90), ex("ex_db_row", 3, 10, 12, 90), ex("ex_lateral_raise", 2, 12, 15, 60), ex("ex_plank", 2, 30, 60, 60)],
      },
      {
        name: { he: "בית B", en: "Home B" },
        exercises: [ex("ex_bulgarian_split", 3, 8, 12, 90), ex("ex_db_shoulder_press", 3, 8, 12, 90), ex("ex_pushup", 3, 8, 15, 60), ex("ex_glute_bridge", 3, 12, 15, 60), ex("ex_hammer_curl", 2, 10, 15, 60)],
      },
      {
        name: { he: "בית C", en: "Home C" },
        exercises: [ex("ex_lunge", 3, 10, 12, 90), ex("ex_db_row", 3, 10, 12, 90), ex("ex_db_bench", 3, 10, 15, 90), ex("ex_overhead_tricep", 2, 10, 15, 60), ex("ex_crunch", 2, 12, 20, 45)],
      },
    ],
  },
  {
    key: "bodyweight_3",
    name: { he: "משקל גוף · 3 אימונים", en: "Bodyweight · 3 days" },
    description: {
      he: "ללא ציוד מלבד מוט מתח (או שולחן יציב לחתירה הפוכה).",
      en: "No equipment besides a pull-up bar (or a sturdy table for inverted rows).",
    },
    daysPerWeek: 3,
    equipment: "bodyweight",
    level: "beginner",
    days: [
      {
        name: { he: "משקל גוף A", en: "Bodyweight A" },
        exercises: [ex("ex_pushup", 3, 8, 15, 75), ex("ex_inverted_row", 3, 8, 12, 75), ex("ex_lunge", 3, 10, 15, 60), ex("ex_glute_bridge", 3, 12, 20, 60), ex("ex_plank", 3, 30, 60, 45)],
      },
      {
        name: { he: "משקל גוף B", en: "Bodyweight B" },
        exercises: [ex("ex_pullup", 3, 3, 8, 120), ex("ex_dips", 3, 5, 12, 90), ex("ex_bulgarian_split", 3, 8, 12, 75), ex("ex_hanging_leg_raise", 3, 6, 12, 60)],
      },
      {
        name: { he: "משקל גוף C", en: "Bodyweight C" },
        exercises: [ex("ex_pushup", 4, 8, 15, 60), ex("ex_inverted_row", 4, 8, 12, 60), ex("ex_lunge", 3, 12, 15, 60), ex("ex_crunch", 3, 12, 20, 45)],
      },
    ],
  },
];

export function templateByKey(key: string) {
  return PLAN_TEMPLATES.find((t) => t.key === key) ?? null;
}

export function suggestTemplate(daysPerWeek: number | null, equipment: string | null): string {
  if (equipment === "bodyweight") return "bodyweight_3";
  if (equipment === "home") return "home_db_3";
  if ((daysPerWeek ?? 3) >= 4) return "upper_lower_4";
  return "full_body_3";
}
