import { notFound } from "next/navigation";
import { requirePageViewer } from "@/lib/viewer";
import { connectEnabled } from "@/lib/connect/config";
import { SCOPE_LABELS } from "@/lib/connect/scopes";
import AppShell, { PageHeader } from "@/components/AppShell";
import AssistantsPanel from "@/components/connect/AssistantsPanel";
import DeliverySchedule from "@/components/connect/DeliverySchedule";
import { getDb } from "@/lib/cf";
import { readDeliveryPrefs } from "@/lib/coach/delivery-prefs";

export const runtime = "edge";
export const dynamic = "force-dynamic";

export default async function AssistantsPage() {
  const viewer = await requirePageViewer();
  if (!connectEnabled()) notFound();
  const d = await readDeliveryPrefs(getDb(), viewer.userId);
  return (
    <AppShell lang={viewer.locale} active={null}>
      <PageHeader title="עוזרות מחוברות" subtitle="חיבור עוזרות AI חיצוניות וניהול הרשאות" back={{ href: "/settings", label: "הגדרות" }} />
      <AssistantsPanel scopeLabels={SCOPE_LABELS} />
      <DeliverySchedule {...d.prefs} timezone={d.tz} quietStart={d.quiet.start} quietEnd={d.quiet.end} />
    </AppShell>
  );
}
