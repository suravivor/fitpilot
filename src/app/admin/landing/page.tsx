import { notFound } from "next/navigation";
import { getViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { isAdmin } from "@/lib/admin";
import { getAdminLanding } from "@/lib/landing/repo";
import AppShell, { PageHeader } from "@/components/AppShell";
import LandingEditor from "@/components/admin/LandingEditor";

export const runtime = "edge";
export const dynamic = "force-dynamic";
export const metadata = { title: "ניהול דף נחיתה · FitPilot", robots: { index: false, follow: false } };

export default async function AdminLandingPage() {
  const viewer = await getViewer();
  if (!viewer || !isAdmin(viewer.email)) notFound();
  const state = await getAdminLanding(getDb());
  return (
    <AppShell lang={viewer.locale} active={null}>
      <PageHeader title="ניהול דף נחיתה" subtitle="עורכים, שומרים טיוטה, בודקים בתצוגה מקדימה ומפרסמים. בלי קוד." />
      <LandingEditor initial={state} />
    </AppShell>
  );
}
