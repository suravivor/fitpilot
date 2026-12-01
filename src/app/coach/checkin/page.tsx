import { requirePageViewer } from "@/lib/viewer";
import { L } from "@/lib/i18n-inline";
import AppShell, { PageHeader } from "@/components/AppShell";
import CheckinFlow from "@/components/coach/CheckinFlow";

export const runtime = "edge";

export default async function CheckinPage() {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  return (
    <AppShell lang={lang} active="coach">
      <PageHeader title={L(lang, "בדיקה שבועית", "Weekly check-in")} back={{ href: "/coach", label: L(lang, "→ המאמן", "← Coach") }} />
      <CheckinFlow lang={lang} />
    </AppShell>
  );
}
