// Deterministic nutrition math (spec §54: use normal code for arithmetic,
// not the model). This produces the INITIAL target only; the coach may
// later recommend changes, but those always go through the approval gate.

export type Sex = "male" | "female" | "other";
export type ActivityLevel = "sedentary" | "light" | "moderate" | "active" | "very_active";

/** Standard Mifflin-St Jeor activity multipliers. */
export const ACTIVITY_FACTORS: Record<string, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

export interface BaselineInput {
  weightKg: number;
  heightCm: number;
  age: number;
  sex: Sex;
  goalType: "weight_loss" | "muscle_gain" | "recomposition" | "maintenance";
  activityLevel?: ActivityLevel | null;
  activityFactor?: number; // legacy override
}

export interface NutritionPlan {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  bmr: number;
  tdee: number;
  activityFactor: number;
  adjustment: number;
  proteinPerKg: number;
  rationale: string;
  steps: Array<{ he: string; en: string }>;
}

export function mifflinBmr(weightKg: number, heightCm: number, age: number, sex: Sex): number {
  // 'other' (or not shared) uses the midpoint of the male/female constants.
  const sexOffset = sex === "male" ? 5 : sex === "female" ? -161 : -78;
  return 10 * weightKg + 6.25 * heightCm - 5 * age + sexOffset;
}

// Framed as an estimate, never a medical fact (spec §43).
export function calculateBaselinePlan(input: BaselineInput): NutritionPlan {
  const { weightKg, heightCm, age, sex, goalType } = input;
  const activityFactor = input.activityFactor ?? ACTIVITY_FACTORS[input.activityLevel ?? "light"] ?? 1.375;

  const bmr = mifflinBmr(weightKg, heightCm, age, sex);
  const tdee = bmr * activityFactor;

  let calorieAdjustment = 0;
  let proteinPerKg = 1.8;
  let rationale = "";
  let why = { he: "", en: "" };

  switch (goalType) {
    case "weight_loss":
      calorieAdjustment = -Math.min(0.2 * tdee, 600); // cap deficit at ~600 kcal/day
      proteinPerKg = 2.0;
      rationale = "Moderate deficit (~15-20% below maintenance) with higher protein to preserve muscle.";
      why = { he: "גירעון מתון (עד 20% ולא יותר מ-600 קלוריות ביום) — מספיק כדי לרדת בקצב בריא בלי לפגוע באנרגיה ובשריר.", en: "A moderate deficit (≤20%, max 600 kcal/day) — enough for healthy loss without hurting energy or muscle." };
      break;
    case "muscle_gain":
      calorieAdjustment = Math.min(0.12 * tdee, 350);
      proteinPerKg = 1.8;
      rationale = "Small surplus to support muscle growth while limiting fat gain.";
      why = { he: "עודף קטן (עד 350 קלוריות) — תומך בבניית שריר תוך הגבלת עלייה בשומן.", en: "A small surplus (≤350 kcal) supports muscle gain while limiting fat gain." };
      break;
    case "recomposition":
      calorieAdjustment = -Math.min(0.12 * tdee, 400);
      proteinPerKg = 2.0;
      rationale = "Mild deficit with high protein — favors simultaneous fat loss and muscle retention.";
      why = { he: "גירעון קל עם חלבון גבוה — מאפשר לרדת בשומן ולשמור ואף לבנות שריר.", en: "A mild deficit with high protein — lose fat while keeping (or building) muscle." };
      break;
    case "maintenance":
    default:
      calorieAdjustment = 0;
      proteinPerKg = 1.6;
      rationale = "Calories set at estimated maintenance.";
      why = { he: "הקלוריות מכוונות לשמירה על המשקל הנוכחי.", en: "Calories are set to maintain your current weight." };
  }

  const calories = Math.round((tdee + calorieAdjustment) / 10) * 10;
  const protein = Math.round(weightKg * proteinPerKg);
  const fat = Math.round((calories * 0.25) / 9); // 25% of calories from fat
  const carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4));

  const steps = [
    {
      he: `קצב חילוף חומרים במנוחה (BMR, נוסחת Mifflin-St Jeor): כ-${Math.round(bmr)} קלוריות ביום.`,
      en: `Resting metabolic rate (BMR, Mifflin-St Jeor): about ${Math.round(bmr)} kcal/day.`,
    },
    {
      he: `כולל פעילות יומית (מקדם ${activityFactor}): הוצאה כוללת (TDEE) של כ-${Math.round(tdee)} קלוריות.`,
      en: `With daily activity (factor ${activityFactor}): total expenditure (TDEE) about ${Math.round(tdee)} kcal.`,
    },
    why,
    {
      he: `חלבון: ${proteinPerKg} גרם לכל ק"ג משקל גוף = ${protein} גרם. שומן: 25% מהקלוריות. פחמימות: היתרה.`,
      en: `Protein: ${proteinPerKg} g per kg body weight = ${protein} g. Fat: 25% of calories. Carbs: the rest.`,
    },
    {
      he: "זו נקודת פתיחה. אחרי שבועיים של תיעוד ושקילות אעדכן את ההערכה לפי מה שקורה בפועל — תמיד באישורך.",
      en: "This is a starting point. After two weeks of logging and weigh-ins I'll refine it from real data — always with your approval.",
    },
  ];

  return {
    calories,
    protein,
    carbs,
    fat,
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    activityFactor,
    adjustment: Math.round(calorieAdjustment),
    proteinPerKg,
    rationale,
    steps,
  };
}
