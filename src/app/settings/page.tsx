import { requirePageViewer } from "@/lib/viewer";
import { getDb, getVar } from "@/lib/cf";
import { getActiveNutritionTarget, getOrCreateSettings } from "@/lib/db";
import { listMemory, listNotifications } from "@/lib/repo/coach";
import { L } from "@/lib/i18n-inline";
import AppShell, { PageHeader } from "@/components/AppShell";
import SettingsPanel from "@/components/settings/SettingsPanel";

export const runtime = "edge";

export default async function SettingsPage() {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  const db = getDb();
  const [settings, target, memory, notifications] = await Promise.all([
    getOrCreateSettings(db, viewer.userId),
    getActiveNutritionTarget(db, viewer.userId),
    listMemory(db, viewer.userId),
    listNotifications(db, viewer.userId, 10),
  ]);
  return (
    <AppShell lang={lang} active={null}>
      <PageHeader title={L(lang, "הגדרות", "Settings")} subtitle={viewer.email} />
      <SettingsPanel
        lang={lang}
        name={viewer.displayName ?? ""}
        settings={settings}
        profile={{
          dietary_prefs: viewer.profile.dietary_prefs,
          allergies: viewer.profile.allergies,
          training_days_per_week: viewer.profile.training_days_per_week,
          equipment: viewer.profile.equipment,
          activity_level: viewer.profile.activity_level,
          timezone: viewer.tz,
        }}
        target={target ? { calories: target.calories_kcal, protein: target.protein_g, carbs: target.carbs_g, fat: target.fat_g } : null}
        memory={memory}
        notifications={notifications as Array<{ id: string; title: string; status: string; created_at: string }>}
        pushConfigured={!!getVar("VAPID_PUBLIC_KEY") && !!getVar("VAPID_PRIVATE_KEY")}
      />
    </AppShell>
  );
}
