import { reauthDeleteEnabled } from "@/lib/oauth/flow";
import { requirePageViewer } from "@/lib/viewer";
import { getDb, getVar } from "@/lib/cf";
import { getActiveNutritionTarget, getOrCreateSettings } from "@/lib/db";
import { listMemory, listNotifications } from "@/lib/repo/coach";
import { L } from "@/lib/i18n-inline";
import AppShell, { PageHeader } from "@/components/AppShell";
import MaskedEmail from "@/components/settings/MaskedEmail";
import SettingsPanel from "@/components/settings/SettingsPanel";
import SignInMethods from "@/components/settings/SignInMethods";
import Link from "next/link";
import { connectEnabled } from "@/lib/connect/config";

export const runtime = "edge";

export default async function SettingsPage({ searchParams }: { searchParams?: { signin?: string } }) {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  const db = getDb();
  const [settings, target, memory, notifications, pw, ident] = await Promise.all([
    getOrCreateSettings(db, viewer.userId),
    getActiveNutritionTarget(db, viewer.userId),
    listMemory(db, viewer.userId),
    listNotifications(db, viewer.userId, 10),
    db.prepare(`SELECT length(password_hash) AS n FROM users WHERE id = ?`).bind(viewer.userId).first<{ n: number }>(),
    db.prepare(`SELECT provider FROM auth_identities WHERE user_id = ? AND provider = 'google' LIMIT 1`).bind(viewer.userId).first<{ provider: "google" | "apple" }>(),
  ]);
  return (
    <AppShell lang={lang} active={null}>
      <PageHeader title={L(lang, "הגדרות", "Settings")} subtitle={<MaskedEmail email={viewer.email} lang={lang} />} />
      {connectEnabled() && (
        <Link href="/settings/assistants" className="mb-5 flex items-center justify-between rounded-card bg-surface p-4 shadow-lift">
          <span>
            <span className="block font-bold">{L(lang, "עוזרות מחוברות", "Connected assistants")}</span>
            <span className="block text-xs text-muted">{L(lang, "חיבור Instinct או עוזרת אחרת, הרשאות והצעות לאישור", "Connect Instinct or another assistant, permissions and proposals")}</span>
          </span>
          <span aria-hidden className="text-muted">‹</span>
        </Link>
      )}
      <SignInMethods lang={lang} message={searchParams?.signin ?? null} />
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
        hasPassword={(pw?.n ?? 0) > 10}
        reauthProvider={ident?.provider ?? null}
        reauthDeleteOn={reauthDeleteEnabled()}
      />
    </AppShell>
  );
}
