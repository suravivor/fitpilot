import Link from "next/link";
import type { Metadata } from "next";
import { getViewer } from "@/lib/viewer";
import { connectEnabled } from "@/lib/connect/config";
import { SCOPE_LABELS } from "@/lib/connect/scopes";
import ConnectFlow from "@/components/connect/ConnectFlow";
import { Pilot } from "@/components/ui/Pilot";

export const runtime = "edge";
export const metadata: Metadata = { title: "חיבור Instinct · FitPilot", robots: { index: false } };

// Entry point from a link (e.g. sent by an assistant). Nothing is created here on load:
// a key is created only when the signed-in user clicks the button (POST from ConnectFlow).
export default async function ConnectPage() {
  const viewer = await getViewer();
  const enabled = connectEnabled();
  return (
    <main className="mx-auto min-h-screen w-full max-w-[520px] px-5 pb-16 pt-[max(env(safe-area-inset-top),24px)]">
      <header className="mb-6 flex items-center gap-3">
        <Pilot size={52} mood="happy" />
        <div>
          <h1 className="text-[24px] font-extrabold leading-tight">חיבור Instinct ל-FitPilot</h1>
          <p className="text-sm text-muted">לחיצה אחת, פחות מדקה, בלי מפתחות. המאמן של FitPilot עובד במלואו גם בלי Instinct.</p>
        </div>
      </header>

      {!enabled ? (
        <p className="rounded-card bg-surface p-4 text-sm shadow-lift">החיבור לעוזרות AI לא זמין כרגע.</p>
      ) : !viewer ? (
        <section className="space-y-4">
          <ul className="space-y-2 rounded-card bg-surface p-4 text-sm leading-relaxed shadow-lift">
            <li>Instinct יכולה לענות לפי הנתונים האמיתיים שלך ב-FitPilot: כמה חלבון נשאר, מה האימון הבא, איך עבר השבוע.</li>
            <li>מה שאישרתם לה בצ'אט (וגם מים, משקל והיקף שדיווחתם) נרשם מיד, ואפשר לבטל או לערוך אותו ב-FitPilot. הערכות תמונה לא ודאיות ומנות שנראות כפולות מחכות לאישור שלכם כאן.</li>
            <li>אפשר לבטל את החיבור בכל רגע, והחשבון והנתונים לא נפגעים.</li>
          </ul>
          <Link href="/login?next=/connect" className="flex h-12 items-center justify-center rounded-[14px] bg-coral-strong font-semibold text-on-coral" data-testid="connect-login">
            התחברות ל-FitPilot
          </Link>
          <p className="text-center text-sm">
            <Link href="/connect/guide" className="text-coral-strong underline">מדריך טכני לעוזרת</Link>
          </p>
        </section>
      ) : (
        <>
          <ConnectFlow scopeLabels={SCOPE_LABELS} hideTitle />
          <p className="text-center text-sm">
            <Link href="/settings/assistants" className="text-coral-strong underline">ניהול החיבורים וההצעות</Link>
          </p>
        </>
      )}
    </main>
  );
}
