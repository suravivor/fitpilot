"use client";
// Task 3.2: record a workout done outside the in-app session flow (e.g. at the gym), without a timer.
// It records the session only; it never invents sets and never changes the plan or targets.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { toast } from "../ui/Toast";

const rid = () => `mw_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export default function MarkWorkoutDone({ lang, next, today, yesterday }: { lang: Lang; next: { id: string; name: string } | null; today: string; yesterday: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [usePlan, setUsePlan] = useState(!!next);
  const [name, setName] = useState("");
  const [date, setDate] = useState(today);
  const [minutes, setMinutes] = useState("");
  const [feeling, setFeeling] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    const title = usePlan && next ? next.name : name.trim();
    if (!title) return toast(L(lang, "חסר שם לאימון", "Workout name is required"), "error");
    setBusy(true);
    const r = await fetch("/api/workouts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clientRequestId: rid(),
        name: title,
        planDayId: usePlan && next ? next.id : null,
        startedAt: `${date}T12:00:00.000Z`,
        durationMinutes: Number(minutes) > 0 ? Math.round(Number(minutes)) : null,
        feeling,
        notes: notes.trim() || null,
        sets: [],
      }),
    });
    setBusy(false);
    if (!r.ok) return toast(L(lang, "לא נשמר. נסה שוב.", "Not saved. Try again."), "error");
    toast(L(lang, "האימון נרשם כבוצע", "Workout marked as done"));
    setOpen(false);
    router.refresh();
  }

  const field = "h-12 w-full rounded-[14px] border border-line bg-paper px-3";
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} data-testid="mark-workout-done">
        <CheckCheck size={16} /> {L(lang, "סימון אימון שבוצע", "Mark a workout as done")}
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={L(lang, "סימון אימון שבוצע", "Mark a workout as done")} closeLabel={L(lang, "סגירה", "Close")}>
        <div className="space-y-3">
          <p className="text-sm text-muted">{L(lang, "לאימון שעשית בלי להפעיל את מסך האימון. התוכנית והיעדים לא משתנים.", "For a workout you did without the session screen. Your plan and targets don't change.")}</p>
          {next && (
            <div className="grid grid-cols-2 gap-2">
              <Button variant={usePlan ? "primary" : "secondary"} size="sm" onClick={() => setUsePlan(true)}>{next.name}</Button>
              <Button variant={!usePlan ? "primary" : "secondary"} size="sm" onClick={() => setUsePlan(false)}>{L(lang, "אימון אחר", "Other workout")}</Button>
            </div>
          )}
          {(!usePlan || !next) && (
            <label className="block">
              <span className="mb-1 block text-sm font-medium">{L(lang, "מה עשית?", "What did you do?")}</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={field} placeholder={L(lang, "לדוגמה: ריצה, אימון כוח בחדר כושר", "e.g. run, gym strength")} />
            </label>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button variant={date === today ? "primary" : "secondary"} size="sm" onClick={() => setDate(today)}>{L(lang, "היום", "Today")}</Button>
            <Button variant={date === yesterday ? "primary" : "secondary"} size="sm" onClick={() => setDate(yesterday)}>{L(lang, "אתמול", "Yesterday")}</Button>
          </div>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{L(lang, "משך בדקות (לא חובה)", "Minutes (optional)")}</span>
            <input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} className={`${field} ltr`} />
          </label>
          <div>
            <span className="mb-1 block text-sm font-medium">{L(lang, "איך הרגיש? (לא חובה)", "How did it feel? (optional)")}</span>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} onClick={() => setFeeling(feeling === n ? null : n)} aria-pressed={feeling === n} className={`h-10 flex-1 rounded-[12px] border text-sm ${feeling === n ? "border-ink bg-ink text-paper" : "border-line"}`}>{n}</button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{L(lang, "הערות (לא חובה)", "Notes (optional)")}</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} className={field} />
          </label>
          <Button size="lg" className="w-full" disabled={busy} onClick={save}>{L(lang, "שמירה", "Save")}</Button>
        </div>
      </Sheet>
    </>
  );
}
