import { requirePageViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { listPlans } from "@/lib/repo/workouts";
import { PLAN_TEMPLATES, suggestTemplate } from "@/lib/training/templates";
import { L } from "@/lib/i18n-inline";
import AppShell, { PageHeader } from "@/components/AppShell";
import PlansManager from "@/components/workout/PlansManager";

export const runtime = "edge";

export default async function PlansPage() {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  const plans = await listPlans(getDb(), viewer.userId);
  const templates = PLAN_TEMPLATES.map((t) => ({ key: t.key, name: t.name[lang], description: t.description[lang], daysPerWeek: t.daysPerWeek, equipment: t.equipment, level: t.level }));
  return (
    <AppShell lang={lang} active="workout">
      <PageHeader title={L(lang, "תוכניות אימון", "Training plans")} back={{ href: "/workout", label: L(lang, "→ אימונים", "← Training") }} />
      <PlansManager lang={lang} plans={plans} templates={templates} suggested={suggestTemplate(viewer.profile.training_days_per_week, viewer.profile.equipment)} />
    </AppShell>
  );
}
