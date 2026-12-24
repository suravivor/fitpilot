import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { addWeightEntry, completeOnboarding, createGoal, setNutritionTarget, updateProfile } from "@/lib/db";
import { calculateBaselinePlan } from "@/lib/nutrition";
import { addMemory, setCommitment } from "@/lib/repo/coach";
import { createPlanFromTemplate, listPlans } from "@/lib/repo/workouts";
import { suggestTemplate } from "@/lib/training/templates";
import { todayLocal } from "@/lib/time";

export const runtime = "edge";

const schema = z.object({
  displayName: z.string().trim().max(40).nullable().optional(),
  goalType: z.enum(["weight_loss", "muscle_gain", "recomposition", "maintenance"]),
  currentWeightKg: z.number().min(30).max(350),
  targetWeightKg: z.number().min(30).max(350).optional().nullable(),
  heightCm: z.number().min(120).max(230),
  // Whole numbers only — decimals or text are rejected (kept from the 1.x fix).
  age: z.number().int().min(14).max(100),
  sex: z.enum(["male", "female", "other"]).default("other"),
  sexConsent: z.boolean().optional().default(false),
  activityLevel: z.enum(["sedentary", "light", "moderate", "active", "very_active"]).default("light"),
  trainingDaysPerWeek: z.number().int().min(0).max(7).nullable().optional(),
  equipment: z.enum(["gym", "home", "bodyweight"]).nullable().optional(),
  dietaryPrefs: z.string().max(300).nullable().optional(),
  allergies: z.string().max(300).nullable().optional(),
  trackingDepth: z.enum(["minimal", "balanced", "detailed"]).default("balanced"),
  timezone: z.string().max(60).optional(),
  preview: z.boolean().optional(), // compute only, don't save
});

export const POST = withViewer(async ({ viewer, req }) => {
  const d = await readJson(req, schema);
  // Sex is only used in the formula if the user agreed; otherwise the neutral midpoint.
  const sexForCalc = d.sexConsent ? d.sex : "other";
  const plan = calculateBaselinePlan({
    weightKg: d.currentWeightKg,
    heightCm: d.heightCm,
    age: d.age,
    sex: sexForCalc,
    goalType: d.goalType,
    activityLevel: d.activityLevel,
  });
  if (d.preview) return json({ ok: true, plan });

  const db = getDb();
  const today = todayLocal(viewer.tz);
  if (d.displayName !== undefined)
    await db.prepare(`UPDATE users SET display_name = ?, updated_at = datetime('now') WHERE id = ?`).bind(d.displayName || null, viewer.userId).run();

  await updateProfile(db, viewer.userId, {
    age: d.age,
    height_cm: d.heightCm,
    sex: d.sexConsent ? d.sex : null,
    tracking_depth: d.trackingDepth,
    ...(d.timezone ? { timezone: d.timezone } : {}),
    ...({
      activity_level: d.activityLevel,
      training_days_per_week: d.trainingDaysPerWeek ?? null,
      equipment: d.equipment ?? null,
      dietary_prefs: d.dietaryPrefs?.trim() || null,
      allergies: d.allergies?.trim() || null,
      sex_consent: d.sexConsent ? 1 : 0,
    } as Record<string, unknown>),
  });

  await addWeightEntry(db, viewer.userId, d.currentWeightKg, today, { source: "REPORTED", confidence: "HIGH", note: "Onboarding baseline" });
  await createGoal(db, viewer.userId, {
    goal_type: d.goalType,
    target_value: d.targetWeightKg ?? null,
    unit: "kg",
    target_waist_cm: null,
    start_date: today,
    target_date: null,
    source: "REPORTED",
    confidence: "HIGH",
    notes: null,
  });
  await setNutritionTarget(db, viewer.userId, {
    calories_kcal: plan.calories,
    protein_g: plan.protein,
    carbs_g: plan.carbs,
    fat_g: plan.fat,
    source: "ESTIMATED",
    confidence: "MEDIUM",
    approved: true, // the user sees the explanation and can edit it right after
    change: {
      kind: "onboarding",
      reason: viewer.locale === "he" ? "יעד התחלתי, מחושב מהנתונים שמסרת בפתיחה (גיל, גובה, משקל, פעילות ומטרה). הוא יתעדכן לפי הנתונים האמיתיים שלך אחרי שבועיים של תיעוד ושקילות." : "Starting target from your onboarding answers. It adapts to your real data after two weeks of logging and weigh-ins.",
      basis: { plan },
    },
  });

  if (d.trainingDaysPerWeek) await setCommitment(db, viewer.userId, "workouts_per_week", d.trainingDaysPerWeek);
  if (d.dietaryPrefs?.trim()) await addMemory(db, viewer.userId, "preference", d.dietaryPrefs.trim(), "onboarding");
  if (d.allergies?.trim()) await addMemory(db, viewer.userId, "constraint", (viewer.locale === "he" ? "להימנע: " : "Avoid: ") + d.allergies.trim(), "onboarding");
  if (d.trainingDaysPerWeek && (await listPlans(db, viewer.userId)).length === 0)
    await createPlanFromTemplate(db, viewer.userId, suggestTemplate(d.trainingDaysPerWeek, d.equipment ?? null), viewer.locale);

  await completeOnboarding(db, viewer.userId);
  return json({ ok: true, plan });
});
