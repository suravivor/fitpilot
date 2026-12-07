// Recovered on 7.12.2026 from the live build (0ed73af+release-202612061216).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { isAdmin, signupReport } from "@/lib/admin";
import { deliveryReport, observationProgress } from "@/lib/coach/delivery-report";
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
  const delivery = await deliveryReport(getDb());
  const obs = observationProgress(new Date().toISOString().slice(0, 10));
  const sum = (k: keyof (typeof delivery)[number]) => delivery.reduce((a, d) => a + Number(d[k]), 0);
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
      <section className="mb-5 rounded-card bg-surface p-4 shadow-lift" data-testid="delivery-observation">
        <h2 className="font-bold">תצפית מסירת הודעות המאמן</h2>
        <p className="mt-1 text-sm text-muted">מתחילת התצפית ({obs.start}). {obs.label}</p>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
          {[
            ["הודעות מאמן", sum("coachMessages")],
            ["Push נשלחו", sum("pushSent")],
            ["Push נכשלו", sum("pushFailed")],
            ["נפתחו מהתראה", sum("pushOpened")],
            ["נמסרו ע״י העוזרת", sum("assistantDeliveries")],
            ["כפילויות", sum("duplicates")],
            ["המלצות", sum("recSuggested")],
            ["התקבלו", sum("recAccepted")],
            ["בוצעו (לפי נתונים)", sum("recDone")],
          ].map(([l, v]) => (
            <div key={String(l)} className="rounded-[12px] bg-paper p-2">
              <div className="text-lg font-extrabold tabular-nums">{v}</div>
              <div className="text-muted">{l}</div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">מדידת &quot;נפתחו מהתראה&quot; קיימת רק מהגרסה שבה נוספה. ימים קודמים יופיעו כ-0.</p>
        {delivery.length > 0 && (
          <table className="mt-3 w-full text-xs tabular-nums">
            <thead><tr className="text-muted"><th className="text-start">יום</th><th>הודעות</th><th>נשלחו</th><th>נכשלו</th><th>נפתחו</th><th>עוזרת</th><th>כפילויות</th></tr></thead>
            <tbody>
              {delivery.map((d) => (
                <tr key={d.date}><td className="ltr text-start">{d.date}</td><td className="text-center">{d.coachMessages}</td><td className="text-center">{d.pushSent}</td><td className="text-center">{d.pushFailed}</td><td className="text-center">{d.pushOpened}</td><td className="text-center">{d.assistantDeliveries}</td><td className={`text-center ${d.duplicates ? "font-bold text-bad" : ""}`}>{d.duplicates}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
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
