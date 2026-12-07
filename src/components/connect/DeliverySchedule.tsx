"use client";
// When assistants deliver coach messages (scheduled pull). Saved in FitPilot — every connected assistant reads it.
import { useState } from "react";
import { toast } from "@/components/ui/Toast";

interface Ex { date: string; allDay?: boolean; start?: string; end?: string }
interface Props { pullTimes: string[]; maxPerPull: number; enabled: boolean; quietExceptions: Ex[]; timezone: string; quietStart: string | null; quietEnd: string | null }

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export default function DeliverySchedule(p: Props) {
  const [times, setTimes] = useState(p.pullTimes);
  const [newTime, setNewTime] = useState("");
  const [max, setMax] = useState(p.maxPerPull);
  const [on, setOn] = useState(p.enabled);
  const [ex, setEx] = useState<Ex[]>(p.quietExceptions);
  const [exDate, setExDate] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(next: { pullTimes?: string[]; maxPerPull?: number; enabled?: boolean; quietExceptions?: Ex[] }) {
    setSaving(true);
    try {
      const r = await fetch("/api/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ delivery: next }) });
      if (!r.ok) throw new Error();
      toast("נשמר", "ok");
      return true;
    } catch {
      toast("לא נשמר. נסו שוב.", "error");
      return false;
    } finally {
      setSaving(false);
    }
  }
  const setTimesSaved = async (t: string[]) => { const s = [...new Set(t)].sort(); if (await save({ pullTimes: s })) setTimes(s); };
  const setExSaved = async (e: Ex[]) => { if (await save({ quietExceptions: e })) setEx(e); };

  return (
    <section className="mt-6 rounded-card bg-surface p-4 shadow-lift" data-testid="delivery-schedule">
      <h2 className="font-bold">מתי העוזרת מוסרת הודעות מהמאמן</h2>
      <p className="mt-1 text-sm text-muted">ההגדרה נשמרת ב-FitPilot, וכל עוזרת מחוברת קוראת אותה (get_delivery_preferences). אזור זמן: <span className="ltr">{p.timezone}</span>.</p>

      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} disabled={saving} onChange={async (e) => { const v = e.target.checked; if (await save({ enabled: v })) setOn(v); }} />
        מסירה מתוזמנת פעילה
      </label>

      <div className="mt-3 flex flex-wrap gap-2" aria-label="שעות משיכה">
        {times.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-pill bg-paper px-3 py-1 text-sm ltr">
            {t}
            {times.length > 1 && <button aria-label={`הסרת ${t}`} disabled={saving} onClick={() => setTimesSaved(times.filter((x) => x !== t))} className="text-muted">×</button>}
          </span>
        ))}
        {times.length < 6 && (
          <span className="inline-flex items-center gap-1">
            <input type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} className="h-8 rounded-[10px] border border-line bg-paper px-2 text-sm" aria-label="שעה חדשה" />
            <button disabled={saving || !HM.test(newTime)} onClick={async () => { await setTimesSaved([...times, newTime]); setNewTime(""); }} className="h-8 rounded-[10px] border border-line px-2 text-sm disabled:opacity-40">הוספה</button>
          </span>
        )}
      </div>

      <label className="mt-3 flex items-center gap-2 text-sm">
        עד
        <select value={max} disabled={saving} onChange={async (e) => { const v = Number(e.target.value); if (await save({ maxPerPull: v })) setMax(v); }} className="h-8 rounded-[10px] border border-line bg-paper px-2">
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        הודעות בכל משיכה
      </label>

      <p className="mt-3 text-sm">שעות שקט: <span className="ltr">{p.quietStart && p.quietEnd ? `${p.quietStart}–${p.quietEnd}` : "לא הוגדרו"}</span> <a href="/settings" className="text-coral-strong underline">(לשינוי בהגדרות)</a></p>
      <div className="mt-2 text-sm">
        <div className="font-semibold">ימים שקטים (חריגים)</div>
        <ul className="mt-1 space-y-1">
          {ex.map((e) => (
            <li key={e.date} className="flex items-center gap-2">
              <span className="ltr">{e.date}</span> — {e.allDay ? "שקט כל היום" : `שקט ${e.start ?? "?"}–${e.end ?? "?"}`}
              <button disabled={saving} onClick={() => setExSaved(ex.filter((x) => x.date !== e.date))} className="text-muted" aria-label={`הסרת ${e.date}`}>×</button>
            </li>
          ))}
        </ul>
        <span className="mt-2 inline-flex items-center gap-1">
          <input type="date" value={exDate} onChange={(e) => setExDate(e.target.value)} className="h-8 rounded-[10px] border border-line bg-paper px-2" aria-label="תאריך שקט" />
          <button disabled={saving || !exDate || ex.some((x) => x.date === exDate) || ex.length >= 30} onClick={async () => { await setExSaved([...ex, { date: exDate, allDay: true }].sort((a, b) => a.date.localeCompare(b.date))); setExDate(""); }} className="h-8 rounded-[10px] border border-line px-2 disabled:opacity-40">יום שקט</button>
        </span>
      </div>
    </section>
  );
}
