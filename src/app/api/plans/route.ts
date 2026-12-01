import { z } from "zod";
import { getDb } from "@/lib/cf";
import { fail, json, readJson, withViewer } from "@/lib/api";
import { createPlanFromTemplate, listPlans } from "@/lib/repo/workouts";
import { PLAN_TEMPLATES, suggestTemplate } from "@/lib/training/templates";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer }) => {
  const plans = await listPlans(getDb(), viewer.userId);
  return json({
    plans,
    templates: PLAN_TEMPLATES.map((t) => ({ key: t.key, name: t.name[viewer.locale], description: t.description[viewer.locale], daysPerWeek: t.daysPerWeek, equipment: t.equipment, level: t.level })),
    suggested: suggestTemplate(viewer.profile.training_days_per_week, viewer.profile.equipment),
  });
});

const schema = z.object({ templateKey: z.string().max(40) });

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const id = await createPlanFromTemplate(getDb(), viewer.userId, b.templateKey, viewer.locale);
  return id ? json({ ok: true, id }, 201) : fail("UNKNOWN_TEMPLATE", 404);
});
