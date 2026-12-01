"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import type { Plan, PlanDay } from "@/lib/repo/workouts";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { Stepper } from "../ui/Stepper";
import { toast } from "../ui/Toast";

interface Tpl {
  key: string;
  name: string;
  description: string;
  daysPerWeek: number;
  equipment: string;
  level: string;
}

export default function PlansManager({ lang, plans, templates, suggested }: { lang: Lang; plans: Plan[]; templates: Tpl[]; suggested: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<PlanDay | null>(null);

  async function call(key: string, url: string, init: RequestInit, ok: string) {
    setBusy(key);
    try {
      const res = await fetch(url, { headers: { "content-type": "application/json" }, ...init });
      if (!res.ok) throw new Error();
      toast(ok);
      router.refresh();
    } catch {
      toast(L(lang, "הפעולה נכשלה", "That didn't work"), "error");
    } finally {
      setBusy(null);
    }
  }

  const eqLabel = (e: string) => (e === "gym" ? L(lang, "חדר כושר", "Gym") : e === "home" ? L(lang, "בית", "Home") : L(lang, "משקל גוף", "Bodyweight"));

  return (
    <div>
      {plans.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2.5 px-1 text-[17px] font-bold">{L(lang, "התוכניות שלי", "My plans")}</h2>
          <ul className="space-y-3">
            {plans.map((p) => (
              <li key={p.id} className={`rounded-card bg-surface p-4 shadow-lift ${p.is_active ? "ring-2 ring-coral" : ""}`}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-bold">{p.name}</div>
                    {p.is_active ? <div className="text-xs font-semibold text-coral-strong">{L(lang, "התוכנית הפעילה", "Active plan")}</div> : null}
                  </div>
                  {!p.is_active && (
                    <Button size="sm" variant="secondary" disabled={busy === p.id} onClick={() => call(p.id, `/api/plans/${p.id}`, { method: "PATCH" }, L(lang, "התוכנית הופעלה", "Plan activated"))}>
                      <Check size={15} /> {L(lang, "הפעלה", "Activate")}
                    </Button>
                  )}
                  <button aria-label={L(lang, "מחיקת תוכנית", "Delete plan")} onClick={() => call(p.id, `/api/plans/${p.id}`, { method: "DELETE" }, L(lang, "התוכנית נמחקה", "Plan deleted"))} className="grid h-9 w-9 place-items-center rounded-full text-muted">
                    <Trash2 size={16} />
                  </button>
                </div>
                <ul className="mt-3 divide-y divide-line">
                  {p.days.map((d) => (
                    <li key={d.id} className="flex items-center gap-2 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold">{d.name}</div>
                        <div className="truncate text-xs text-muted">{d.exercises.map((e) => e.exercise_name.replace(/\s*\(.*\)/, "")).join(" · ")}</div>
                      </div>
                      <button onClick={() => setEditing(d)} aria-label={L(lang, "עריכה", "Edit")} className="grid h-9 w-9 place-items-center rounded-full bg-surface-2">
                        <Pencil size={15} />
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2.5 px-1 text-[17px] font-bold">{L(lang, "תוכניות מוכנות", "Ready-made plans")}</h2>
        <ul className="space-y-3">
          {templates.map((t) => (
            <li key={t.key} className="rounded-card bg-surface p-4 shadow-lift">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-bold">{t.name}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                    <span className="rounded-pill bg-surface-2 px-2 py-0.5">{eqLabel(t.equipment)}</span>
                    <span className="rounded-pill bg-surface-2 px-2 py-0.5">{t.level === "beginner" ? L(lang, "מתחילים", "Beginner") : L(lang, "בינוני", "Intermediate")}</span>
                    {t.key === suggested && (
                      <span className="inline-flex items-center gap-1 rounded-pill bg-coral-soft px-2 py-0.5 font-semibold text-coral-strong">
                        <Sparkles size={11} /> {L(lang, "מומלץ עבורך", "Suggested for you")}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <p className="mt-2 text-sm text-muted">{t.description}</p>
              <Button size="sm" className="mt-3" disabled={busy === t.key} onClick={() => call(t.key, "/api/plans", { method: "POST", body: JSON.stringify({ templateKey: t.key }) }, L(lang, "התוכנית נוספה והופעלה", "Plan added and activated"))}>
                <Plus size={15} /> {L(lang, "להתחיל עם התוכנית", "Use this plan")}
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <Sheet open={editing != null} onClose={() => setEditing(null)} title={editing?.name} closeLabel={L(lang, "סגירה", "Close")}>
        {editing && <DayEditor key={editing.id} lang={lang} day={editing} onSaved={() => { setEditing(null); router.refresh(); }} />}
      </Sheet>
    </div>
  );
}

function DayEditor({ lang, day, onSaved }: { lang: Lang; day: PlanDay; onSaved: () => void }) {
  const [rows, setRows] = useState(day.exercises.map((e) => ({ exerciseId: e.exercise_id, exerciseName: e.exercise_name, sets: e.target_sets, repMin: e.rep_min, repMax: e.rep_max, rest: e.rest_seconds })));
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <ul className="space-y-4">
        {rows.map((r, i) => (
          <li key={i} className="rounded-[14px] bg-surface-2 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium">{r.exerciseName}</span>
              <button aria-label={L(lang, "הסרה", "Remove")} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="text-bad">
                <Trash2 size={16} />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs text-muted">
              <div>{L(lang, "סטים", "Sets")}<Stepper value={r.sets} min={1} max={10} onChange={(v) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, sets: v } : x)))} /></div>
              <div>{L(lang, "חזרות מ-", "Reps from")}<Stepper value={r.repMin} min={1} max={50} onChange={(v) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, repMin: v, repMax: Math.max(v, x.repMax) } : x)))} /></div>
              <div>{L(lang, "עד", "to")}<Stepper value={r.repMax} min={1} max={60} onChange={(v) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, repMax: Math.max(x.repMin, v) } : x)))} /></div>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted">{L(lang, "הוספת תרגילים חדשים אפשרית תוך כדי אימון — הם יופיעו בהיסטוריה.", "You can add new exercises during a workout — they'll show in history.")}</p>
      <Button
        size="lg"
        className="mt-4 w-full"
        disabled={busy || rows.length === 0}
        onClick={async () => {
          setBusy(true);
          const res = await fetch(`/api/plans/day/${day.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ exercises: rows }) });
          setBusy(false);
          if (res.ok) {
            toast(L(lang, "נשמר", "Saved"));
            onSaved();
          } else toast(L(lang, "השמירה נכשלה", "Save failed"), "error");
        }}
      >
        {L(lang, "שמירה", "Save")}
      </Button>
    </div>
  );
}
