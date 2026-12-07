// Recovered on 7.12.2026 from the live build (0ed73af+release-202612061216).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { isAdmin, signupReport } from "@/lib/admin";
import Link from "next/link";
import AppShell, { PageHeader } from "@/components/AppShell";

export const runtime = "edge";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "FitPilot — משתמשים", robots: { index: false, follow: false } };

function when(s: string | null): string {
  if (!s) return "—";
  const d = new Date(s.replace(" ", "T") + "Z");
  return Number.isNaN(d.getTime())
    ? s
    : d.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default async function AdminPage() {
  const viewer = await getViewer();
  if (!viewer || !isAdmin(viewer.email)) notFound();
  const r = await signupReport(getDb());
  const stats = [
    { label: "משתמשים רשומים", value: r.total },
    { label: "הצטרפו ב-7 הימים האחרונים", value: r.lastWeek },
    { label: "השלימו הגדרה ראשונית", value: r.onboarded },
    { label: "פעילים ב-7 הימים האחרונים", value: r.activeLastWeek },
  ];
  return (
    <AppShell lang={viewer.locale} active={null}>
      <PageHeader title="משתמשים" subtitle="מי נרשם ומי משתמש. ללא נתוני בריאות." />
      <Link href="/admin/landing" className="mb-5 flex items-center justify-between rounded-card bg-surface p-4 font-semibold shadow-lift" data-testid="admin-landing-link">
        ניהול דף נחיתה
        <span className="text-sm font-normal text-muted">עריכת הטקסטים ופרסום</span>
      </Link>
      <div className="mb-5 grid grid-cols-2 gap-3">
        {stats.map((s) => (
          <div key={s.label} className="rounded-card bg-surface p-4 shadow-lift">
            <div className="text-[28px] font-extrabold leading-none tabular-nums">{s.value}</div>
            <div className="mt-2 text-sm text-muted">{s.label}</div>
          </div>
        ))}
      </div>
      <ul className="flex flex-col gap-2">
        {r.users.map((u) => (
          <li key={u.email} className="rounded-card bg-surface p-4 shadow-lift">
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate font-semibold ltr">{u.email}</span>
              {!u.onboarded && <span className="shrink-0 text-xs text-muted">לא השלים הגדרה</span>}
            </div>
            {u.display_name && <div className="mt-0.5 text-sm">{u.display_name}</div>}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <span>נרשם: {when(u.created_at)}</span>
              <span>פעילות אחרונה: {when(u.last_active)}</span>
            </div>
          </li>
        ))}
        {r.users.length === 0 && <li className="text-muted">עוד אין משתמשים.</li>}
      </ul>
      {r.total > r.users.length && <p className="mt-3 text-xs text-muted">מוצגים {r.users.length} האחרונים מתוך {r.total}.</p>}
    </AppShell>
  );
}
