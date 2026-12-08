import Link from "next/link";
import { CalendarCheck, ChevronLeft } from "lucide-react";
import { requirePageViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { listMessages, markAllRead } from "@/lib/repo/coach";
import { getLatestInsight } from "@/lib/db";
import { L } from "@/lib/i18n-inline";
import AppShell from "@/components/AppShell";
import { Pilot } from "@/components/ui/Pilot";
import ChatThread from "@/components/coach/ChatThread";
import { assistantTimeline } from "@/lib/connect/timeline";
import { buildSnapshot } from "@/lib/coach/snapshot";
import { learningState, learningSummary, patterns } from "@/lib/coach/learning";
import LearningCard from "@/components/coach/LearningCard";

export const runtime = "edge";

export default async function CoachPage() {
  const viewer = await requirePageViewer();
  const lang = viewer.locale;
  const db = getDb();
  const [messages, pending, assistant] = await Promise.all([listMessages(db, viewer.userId, 60), getLatestInsight(db, viewer.userId, "weekly_checkin"), assistantTimeline(db, viewer.userId)]);
  await markAllRead(db, viewer.userId);
  // Learning coach: what the data says this user follows, skips or struggles with (fails soft to nothing).
  const snap = await buildSnapshot(db, { userId: viewer.userId, locale: lang, tz: viewer.tz, name: viewer.displayName, profile: viewer.profile });
  const learned = learningSummary(await learningState(db, viewer.userId, snap.today), await patterns(db, snap));
  const hasPending = pending?.approval_state === "PENDING";

  return (
    <AppShell lang={lang} active="coach">
      <header className="mb-4 flex items-center gap-3">
        <Pilot size={52} mood="happy" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[24px] font-extrabold leading-tight">{L(lang, "פיילוט, המאמן שלך", "Pilot, your coach")}</h1>
          <p className="text-sm text-muted">{L(lang, "מכיר את הנתונים שלך ועונה רק לפיהם", "Knows your data and answers from it only")}</p>
        </div>
      </header>

      <Link href="/coach/checkin" className={`mb-4 flex items-center gap-3 rounded-card p-4 shadow-lift ${hasPending ? "bg-coral-soft" : "bg-surface"}`}>
        <CalendarCheck size={24} className={hasPending ? "text-coral-strong" : "text-sage"} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{hasPending ? L(lang, "הצעה מהבדיקה השבועית מחכה לאישורך", "A check-in proposal awaits your approval") : L(lang, "הבדיקה השבועית", "Weekly check-in")}</div>
          <div className="text-xs text-muted">{L(lang, "מה קרה השבוע, האם הקצב מתאים, ומה כדאי לשנות", "What happened, is the pace right, what to change")}</div>
        </div>
        <ChevronLeft size={18} className="text-muted ltr:rotate-180" />
      </Link>

      <LearningCard summary={learned} />

      <ChatThread lang={lang} initial={messages} assistant={assistant} />
    </AppShell>
  );
}
