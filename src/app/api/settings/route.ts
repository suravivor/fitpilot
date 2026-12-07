import { z } from "zod";
import { deliveryPrefsSchema, writeDeliveryPrefs } from "@/lib/coach/delivery-prefs";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { getOrCreateSettings, updateProfile, updateSettings, updateUserLocale } from "@/lib/db";
import { safeTz } from "@/lib/time";

export const runtime = "edge";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
// Toggles may arrive as true/false or as 1/0 (the settings screen sends 1/0).
const zb = z.union([z.boolean(), z.number().int().min(0).max(1)]).transform((v) => !!v);

const schema = z.object({
  locale: z.enum(["he", "en"]).optional(),
  displayName: z.string().trim().max(40).nullable().optional(),
  timezone: z.string().max(60).optional(),
  trackingDepth: z.enum(["minimal", "balanced", "detailed"]).optional(),
  notificationsEnabled: zb.optional(),
  proactiveCoachingEnabled: zb.optional(),
  workoutReminders: zb.optional(),
  nutritionReminders: zb.optional(),
  waterReminders: zb.optional(),
  weighReminders: zb.optional(),
  checkinReminders: zb.optional(),
  quietHoursStart: hm.nullable().optional(),
  quietHoursEnd: hm.nullable().optional(),
  morningTime: hm.optional(),
  eveningTime: hm.optional(),
  maxDailyNotifications: z.number().int().min(0).max(8).optional(),
  theme: z.enum(["system", "light", "dark"]).optional(),
  waterGoalMl: z.number().int().min(500).max(6000).optional(),
  checkinDay: z.number().int().min(0).max(6).optional(),
  checkinTime: hm.nullable().optional(),
  // Scheduled pull delivery to assistants (FitPilot is the source of truth; see lib/coach/delivery-prefs.ts).
  delivery: deliveryPrefsSchema.partial().optional(),
  dietaryPrefs: z.string().max(300).nullable().optional(),
  allergies: z.string().max(300).nullable().optional(),
  trainingDaysPerWeek: z.number().int().min(0).max(7).nullable().optional(),
  equipment: z.enum(["gym", "home", "bodyweight"]).nullable().optional(),
  activityLevel: z.enum(["sedentary", "light", "moderate", "active", "very_active"]).optional(),
});

export const GET = withViewer(async ({ viewer }) => json({ settings: await getOrCreateSettings(getDb(), viewer.userId) }));

export const POST = withViewer(async ({ viewer, req }) => {
  const d = await readJson(req, schema);
  const db = getDb();
  // Language never touches other data (spec §1).
  if (d.locale) await updateUserLocale(db, viewer.userId, d.locale);
  if (d.displayName !== undefined)
    await db.prepare(`UPDATE users SET display_name = ?, updated_at = datetime('now') WHERE id = ?`).bind(d.displayName || null, viewer.userId).run();

  const profile: Record<string, unknown> = {};
  if (d.trackingDepth) profile.tracking_depth = d.trackingDepth;
  if (d.timezone) profile.timezone = safeTz(d.timezone);
  if (d.dietaryPrefs !== undefined) profile.dietary_prefs = d.dietaryPrefs?.trim() || null;
  if (d.allergies !== undefined) profile.allergies = d.allergies?.trim() || null;
  if (d.trainingDaysPerWeek !== undefined) profile.training_days_per_week = d.trainingDaysPerWeek;
  if (d.equipment !== undefined) profile.equipment = d.equipment;
  if (d.activityLevel) profile.activity_level = d.activityLevel;
  if (Object.keys(profile).length) await updateProfile(db, viewer.userId, profile as Parameters<typeof updateProfile>[2]);

  const s: Record<string, unknown> = {};
  const b = (v: boolean | undefined) => (v == null ? undefined : v ? 1 : 0);
  const map: Array<[string, unknown]> = [
    ["notifications_enabled", b(d.notificationsEnabled)],
    ["proactive_coaching_enabled", b(d.proactiveCoachingEnabled)],
    ["workout_reminders", b(d.workoutReminders)],
    ["nutrition_reminders", b(d.nutritionReminders)],
    ["water_reminders", b(d.waterReminders)],
    ["weigh_reminders", b(d.weighReminders)],
    ["checkin_reminders", b(d.checkinReminders)],
    ["quiet_hours_start", d.quietHoursStart],
    ["quiet_hours_end", d.quietHoursEnd],
    ["morning_time", d.morningTime],
    ["evening_time", d.eveningTime],
    ["max_daily_notifications", d.maxDailyNotifications],
    ["theme", d.theme],
    ["water_goal_ml", d.waterGoalMl],
    // Setting a goal by hand makes it the user's own: suggestions never replace it again.
    ["water_goal_custom", d.waterGoalMl !== undefined ? 1 : undefined],
    ["checkin_day", d.checkinDay],
    ["checkin_time", d.checkinTime],
  ];
  for (const [k, v] of map) if (v !== undefined) s[k] = v;
  if (Object.keys(s).length) await updateSettings(db, viewer.userId, s as Parameters<typeof updateSettings>[2]);
  if (d.delivery) await writeDeliveryPrefs(db, viewer.userId, d.delivery);
  return json({ ok: true });
});
