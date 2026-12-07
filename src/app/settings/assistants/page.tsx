import { notFound } from "next/navigation";
import { requirePageViewer } from "@/lib/viewer";
import { connectEnabled } from "@/lib/connect/config";
import { SCOPE_LABELS } from "@/lib/connect/scopes";
import AppShell, { PageHeader } from "@/components/AppShell";
import AssistantsPanel from "@/components/connect/AssistantsPanel";

export const runtime = "edge";
export const dynamic = "force-dynamic";

export default async function AssistantsPage() {
  const viewer = await requirePageViewer();
  if (!connectEnabled()) notFound();
  return (
    <AppShell lang={viewer.locale} active={null}>
      <PageHeader title="עוזרות מחוברות" subtitle="חיבור עוזרות AI חיצוניות וניהול הרשאות" back={{ href: "/settings", label: "הגדרות" }} />
      <AssistantsPanel scopeLabels={SCOPE_LABELS} />
    </AppShell>
  );
}
