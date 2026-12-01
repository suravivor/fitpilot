"use client";
// Live workout logging. Goals: one tap per set, last session's numbers
// pre-filled, a rest timer that starts itself, nothing lost on reload.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUp, Check, ChevronDown, Info, Link2, Minus, Pause, Plus, Search, Trash2, TrendingDown, X } from "lucide-react";
import { L, newRequestId, type Lang } from "@/lib/i18n-inline";
import { Sheet } from "../ui/Sheet";
import { Button } from "../ui/Button";
import { Pilot } from "../ui/Pilot";
import { toast } from "../ui/Toast";

type SetType = "normal" | "warmup" | "drop" | "failure";
interface SetRow {
  type: SetType;
  weight: number | null;
  reps: number | null;
  rir: number | null;
  done: boolean;
}
interface Advice {
  kind: "increase_load" | "add_reps" | "hold" | "reduce_load" | "first_time";
  weight?: number;
  reps?: number;
  reason: string;
}
interface Ex {
  name: string;
  exerciseId: string | null;
  repMin: number;
  repMax: number;
  rest: number;
  equipment: string | null;
  lastDate: string | null;
  last: Array<{ reps: number | null; weightKg: number | null; rir: number | null }>;
  advice: Advice | null;
  superset: boolean; // linked with the next exercise
  sets: SetRow[];
}
interface Session {
  v: 1;
  clientRequestId: string;
  dayId: string | null;
  name: string | null;
  startedAt: string;
  exercises: Ex[];
}

const STORE = "fp-workout-session";
const TYPE_LABEL: Record<SetType, { he: string; en: string }> = {
  normal: { he: "", en: "" },
  warmup: { he: "ח", en: "W" },
  drop: { he: "D", en: "D" },
  failure: { he: "F", en: "F" },
};

function buildSets(e: Omit<Ex, "sets" | "superset">, count: number): SetRow[] {
  return Array.from({ length: count }, (_, i) => {
    const last = e.last[i] ?? e.last[e.last.length - 1];
    const weight =
      e.advice && "weight" in e.advice && e.advice.weight != null ? e.advice.weight : last?.weightKg ?? null;
    const reps = e.advice && "reps" in e.advice && e.advice.reps != null ? e.advice.reps : last?.reps ?? e.repMin;
    return { type: "normal", weight, reps, rir: null, done: false };
  });
}

function fmt(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function WorkoutSession({ lang, dayId, free }: { lang: Lang; dayId: string | null; free: boolean }) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [rest, setRest] = useState<{ until: number; total: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<null | { volume: number; sets: number; minutes: number; prs: Array<{ exercise: string; kind: string; value: number; previous: number }> }>(null);
  const [openAdvice, setOpenAdvice] = useState<number | null>(null);
  const beeped = useRef(false);

  // Load: resume an unfinished session for the same day, else prefill from the server.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = localStorage.getItem(STORE);
        if (raw) {
          const s = JSON.parse(raw) as Session;
          const fresh = Date.now() - new Date(s.startedAt).getTime() < 12 * 3600_000;
          if (s.v === 1 && fresh && (free || !dayId || s.dayId === dayId)) {
            setSession(s);
            setLoading(false);
            return;
          }
        }
      } catch {}
      const qs = dayId ? `?day=${encodeURIComponent(dayId)}` : free ? "?exercises=" : "";
      try {
        const res = await fetch(`/api/workouts/prefill${qs}`);
        const data = (await res.json()) as { day: { id: string; name: string } | null; exercises: Array<Omit<Ex, "sets" | "superset"> & { sets: number }> };
        if (cancelled) return;
        setSession({
          v: 1,
          clientRequestId: newRequestId(),
          dayId: data.day?.id ?? null,
          name: data.day?.name ?? (lang === "he" ? "אימון חופשי" : "Free workout"),
          startedAt: new Date().toISOString(),
          exercises: data.exercises.map((e) => ({ ...e, superset: false, sets: buildSets(e, e.sets) })),
        });
      } catch {
        toast(L(lang, "לא הצלחתי לטעון את האימון. בדוק חיבור.", "Couldn't load the workout. Check your connection."), "error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dayId, free, lang]);

  useEffect(() => {
    if (session && !summary) localStorage.setItem(STORE, JSON.stringify(session));
  }, [session, summary]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  // Rest timer end: vibrate + short tone, once.
  useEffect(() => {
    if (!rest) return;
    const left = (rest.until - now) / 1000;
    if (left <= 0 && !beeped.current) {
      beeped.current = true;
      try {
        navigator.vibrate?.([180, 80, 180]);
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.15, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
        o.connect(g).connect(ctx.destination);
        o.start();
        o.stop(ctx.currentTime + 0.5);
      } catch {}
      setTimeout(() => setRest(null), 1500);
    }
  }, [now, rest]);

  const update = useCallback((fn: (s: Session) => Session) => setSession((s) => (s ? fn(structuredClone(s)) : s)), []);

  function toggleDone(ei: number, si: number) {
    if (!session) return;
    const ex = session.exercises[ei];
    const set = ex.sets[si];
    const willBeDone = !set.done;
    if (willBeDone && (set.reps == null || set.reps <= 0)) {
      toast(L(lang, "צריך למלא חזרות", "Enter reps first"), "error");
      return;
    }
    update((s) => {
      s.exercises[ei].sets[si].done = willBeDone;
      return s;
    });
    if (willBeDone) {
      // In a superset, rest only after the last exercise of the pair.
      const inSupersetWithNext = ex.superset && ei + 1 < session.exercises.length;
      if (!inSupersetWithNext) {
        beeped.current = false;
        setRest({ until: Date.now() + ex.rest * 1000, total: ex.rest });
      }
    }
  }

  const stats = useMemo(() => {
    if (!session) return { done: 0, total: 0, volume: 0 };
    let done = 0,
      total = 0,
      volume = 0;
    for (const e of session.exercises)
      for (const s of e.sets) {
        total++;
        if (s.done) {
          done++;
          if (s.type !== "warmup") volume += (s.weight ?? 0) * (s.reps ?? 0);
        }
      }
    return { done, total, volume: Math.round(volume) };
  }, [session]);

  async function finish(feeling: number | null) {
    if (!session) return;
    const sets = session.exercises.flatMap((e, ei) => {
      let n = 0;
      return e.sets
        .filter((s) => s.done)
        .map((s) => ({
          exerciseId: e.exerciseId,
          exerciseName: e.name,
          exerciseOrder: ei,
          setNumber: ++n,
          setType: s.type,
          reps: s.reps,
          weightKg: s.weight,
          rir: s.rir,
          supersetGroup: e.superset || (ei > 0 && session.exercises[ei - 1].superset) ? `s${ei - (e.superset ? 0 : 1)}` : null,
        }));
    });
    if (!sets.length) {
      toast(L(lang, "עוד לא סימנת סטים שבוצעו", "No completed sets yet"), "error");
      return;
    }
    setSaving(true);
    try {
      const minutes = Math.max(1, Math.round((Date.now() - new Date(session.startedAt).getTime()) / 60000));
      const res = await fetch("/api/workouts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientRequestId: session.clientRequestId, name: session.name, planDayId: session.dayId, startedAt: session.startedAt, durationMinutes: minutes, feeling, sets }),
      });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { prs: Array<{ exercise: string; kind: string; value: number; previous: number }> };
      localStorage.removeItem(STORE);
      setFinishing(false);
      setSummary({ volume: stats.volume, sets: sets.filter((s) => s.setType !== "warmup").length, minutes, prs: data.prs ?? [] });
      router.refresh();
    } catch {
      toast(L(lang, "השמירה נכשלה. האימון שמור במכשיר — נסה שוב.", "Saving failed. The workout is kept on this device — try again."), "error");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="mx-auto max-w-[520px] p-6"><div className="h-40 animate-pulse rounded-card bg-surface-2" /></div>;

  if (summary)
    return (
      <main className="mx-auto flex min-h-screen max-w-[520px] flex-col items-center px-5 pb-10 pt-16 text-center animate-pop">
        <Pilot size={92} mood="cheer" />
        <h1 className="mt-4 text-2xl font-extrabold">{L(lang, "אימון הושלם", "Workout complete")}</h1>
        <div className="mt-6 grid w-full grid-cols-3 gap-3">
          {[
            { v: summary.minutes, l: L(lang, "דקות", "min") },
            { v: summary.sets, l: L(lang, "סטים", "sets") },
            { v: summary.volume.toLocaleString("en-US"), l: L(lang, 'ק"ג נפח', "kg volume") },
          ].map((x) => (
            <div key={x.l} className="rounded-card bg-surface p-3 shadow-lift">
              <div className="num ltr text-[34px]">{x.v}</div>
              <div className="text-xs text-muted">{x.l}</div>
            </div>
          ))}
        </div>
        {summary.prs.length > 0 && (
          <div className="mt-5 w-full rounded-card bg-coral-soft p-4 text-start">
            <div className="mb-2 flex items-center gap-2 font-bold"><ArrowUp size={18} className="text-coral-strong" /> {L(lang, "שיאים אישיים חדשים", "New personal records")}</div>
            <ul className="space-y-1 text-sm">
              {summary.prs.map((p, i) => (
                <li key={i}>
                  {p.exercise}: <span className="ltr font-semibold">{p.value} kg</span> <span className="text-muted ltr">({L(lang, "קודם", "was")} {p.previous})</span>
                  {p.kind === "e1rm" ? <span className="text-xs text-muted"> · {L(lang, "1RM משוער", "est. 1RM")}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="mt-5 text-sm text-muted">{L(lang, "עכשיו: חלבון, מים ושינה טובה — שם קורה השיפור.", "Now: protein, water and good sleep — that's where progress happens.")}</p>
        <div className="mt-6 grid w-full gap-2">
          <Link href="/" className="flex h-14 items-center justify-center rounded-[16px] bg-coral-strong font-semibold text-on-coral">{L(lang, "לדף הבית", "Home")}</Link>
          <Link href="/workout" className="flex h-12 items-center justify-center rounded-[14px] border border-line bg-surface font-semibold">{L(lang, "לאימונים", "Training")}</Link>
        </div>
      </main>
    );

  if (!session) return null;
  const elapsed = Math.floor((now - new Date(session.startedAt).getTime()) / 1000);
  const restLeft = rest ? (rest.until - now) / 1000 : 0;

  return (
    <main className="mx-auto min-h-screen w-full max-w-[560px] px-3 pb-44 pt-[max(env(safe-area-inset-top),12px)]">
      <header className="sticky top-0 z-10 -mx-3 mb-3 flex items-center gap-3 bg-paper/95 px-3 py-2 backdrop-blur">
        <Link href="/workout" aria-label={L(lang, "יציאה (האימון נשמר במכשיר)", "Leave (kept on this device)")} className="grid h-10 w-10 place-items-center rounded-full bg-surface shadow-lift">
          <X size={20} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="truncate font-bold">{session.name}</div>
          <div className="text-xs text-muted ltr">
            {fmt(elapsed)} · {stats.done}/{stats.total} · {stats.volume.toLocaleString("en-US")} kg
          </div>
        </div>
        <Button size="sm" onClick={() => setFinishing(true)}>{L(lang, "סיום", "Finish")}</Button>
      </header>

      <ol className="space-y-3">
        {session.exercises.map((ex, ei) => {
          const adv = ex.advice;
          const linkedPrev = ei > 0 && session.exercises[ei - 1].superset;
          return (
            <li key={`${ex.name}-${ei}`} className={`rounded-card bg-surface p-3.5 shadow-lift ${ex.superset || linkedPrev ? "border-s-4 border-protein" : ""}`}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="font-bold leading-snug">{ex.name}</h2>
                  <p className="text-xs text-muted">
                    {L(lang, "יעד", "Target")} <span className="ltr">{ex.sets.length}×{ex.repMin}–{ex.repMax}</span>
                    {ex.last.length > 0 && (
                      <>
                        {" · "}
                        {L(lang, "בפעם הקודמת", "Last time")}: <span className="ltr">{ex.last.map((l) => `${l.weightKg ?? 0}×${l.reps ?? 0}`).join(", ")}</span>
                      </>
                    )}
                  </p>
                </div>
                <button
                  aria-label={L(lang, "הסר תרגיל", "Remove exercise")}
                  onClick={() => update((s) => ({ ...s, exercises: s.exercises.filter((_, i) => i !== ei) }))}
                  className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-surface-2"
                >
                  <Trash2 size={16} />
                </button>
              </div>

              {adv && (
                <button onClick={() => setOpenAdvice(openAdvice === ei ? null : ei)} className={`mt-2 flex w-full items-start gap-2 rounded-[12px] p-2.5 text-start text-sm ${adv.kind === "increase_load" ? "bg-sage-soft" : adv.kind === "reduce_load" ? "bg-coral-soft" : "bg-surface-2"}`}>
                  {adv.kind === "increase_load" ? <ArrowUp size={17} className="mt-0.5 shrink-0 text-sage" /> : adv.kind === "reduce_load" ? <TrendingDown size={17} className="mt-0.5 shrink-0 text-coral-strong" /> : adv.kind === "hold" ? <Pause size={17} className="mt-0.5 shrink-0" /> : <Info size={17} className="mt-0.5 shrink-0" />}
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">
                      {adv.kind === "increase_load"
                        ? L(lang, `להעלות ל-${adv.weight} ק"ג`, `Go up to ${adv.weight} kg`)
                        : adv.kind === "add_reps"
                        ? L(lang, `להוסיף חזרה (${adv.reps})`, `Add a rep (${adv.reps})`)
                        : adv.kind === "hold"
                        ? L(lang, "להישאר באותו משקל", "Hold the load")
                        : adv.kind === "reduce_load"
                        ? L(lang, `להוריד ל-${adv.weight} ק"ג`, `Drop to ${adv.weight} kg`)
                        : L(lang, "פעם ראשונה בתרגיל", "First time on this exercise")}
                    </span>
                    {openAdvice === ei && <span className="mt-1 block text-[13px] leading-relaxed text-ink/75">{adv.reason}</span>}
                  </span>
                  <ChevronDown size={16} className={`mt-0.5 shrink-0 text-muted ${openAdvice === ei ? "rotate-180" : ""}`} />
                </button>
              )}

              <div className="mt-3 grid grid-cols-[38px_1fr_1fr_56px_48px] items-center gap-2 px-0.5 text-[11px] font-medium text-muted">
                <span className="text-center">{L(lang, "סט", "Set")}</span>
                <span className="text-center">{L(lang, 'ק"ג', "kg")}</span>
                <span className="text-center">{L(lang, "חזרות", "Reps")}</span>
                <span className="text-center">RIR</span>
                <span />
              </div>
              <ul className="mt-1 space-y-1.5">
                {ex.sets.map((st, si) => {
                  const normalIndex = ex.sets.slice(0, si + 1).filter((x) => x.type !== "warmup").length;
                  return (
                    <li key={si} className={`grid grid-cols-[38px_1fr_1fr_56px_48px] items-center gap-2 rounded-[12px] p-0.5 transition ${st.done ? "bg-sage-soft" : ""}`}>
                      <button
                        onClick={() =>
                          update((s) => {
                            const order: SetType[] = ["normal", "warmup", "drop", "failure"];
                            const cur = s.exercises[ei].sets[si];
                            cur.type = order[(order.indexOf(cur.type) + 1) % order.length];
                            return s;
                          })
                        }
                        aria-label={L(lang, "סוג סט", "Set type")}
                        className={`h-11 rounded-[10px] text-sm font-bold ${st.type === "warmup" ? "bg-carbs-soft text-warn" : st.type === "drop" ? "bg-protein-soft text-protein" : st.type === "failure" ? "bg-coral-soft text-coral-strong" : "bg-surface-2"}`}
                      >
                        {st.type === "normal" ? normalIndex : TYPE_LABEL[st.type][lang]}
                      </button>
                      <input
                        type="number"
                        inputMode="decimal"
                        aria-label={L(lang, "משקל", "Weight")}
                        value={st.weight ?? ""}
                        placeholder="0"
                        onChange={(e) =>
                          update((s) => {
                            const v = e.target.value === "" ? null : Number(e.target.value);
                            const list = s.exercises[ei].sets;
                            list[si].weight = v;
                            // Carry a typed weight forward to later sets that are still empty.
                            if (v != null) for (let k = si + 1; k < list.length; k++) if (!list[k].done && list[k].weight == null && list[k].type === list[si].type) list[k].weight = v;
                            return s;
                          })
                        }
                        className="h-11 w-full rounded-[10px] border border-line bg-surface text-center text-lg font-semibold outline-none ltr"
                      />
                      <input
                        type="number"
                        inputMode="numeric"
                        aria-label={L(lang, "חזרות", "Reps")}
                        value={st.reps ?? ""}
                        placeholder="0"
                        onChange={(e) => update((s) => { s.exercises[ei].sets[si].reps = e.target.value === "" ? null : Math.round(Number(e.target.value)); return s; })}
                        className="h-11 w-full rounded-[10px] border border-line bg-surface text-center text-lg font-semibold outline-none ltr"
                      />
                      <select
                        aria-label="RIR"
                        value={st.rir ?? ""}
                        onChange={(e) => update((s) => { s.exercises[ei].sets[si].rir = e.target.value === "" ? null : Number(e.target.value); return s; })}
                        className="h-11 w-full rounded-[10px] border border-line bg-surface text-center text-sm"
                      >
                        <option value="">–</option>
                        {[0, 1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                      <button
                        onClick={() => toggleDone(ei, si)}
                        aria-label={st.done ? L(lang, "בטל סימון", "Undo") : L(lang, "סמן סט כבוצע", "Mark set done")}
                        aria-pressed={st.done}
                        className={`grid h-11 w-12 place-items-center rounded-[10px] transition active:scale-95 ${st.done ? "bg-sage text-white dark:text-paper" : "bg-surface-2 text-muted"}`}
                      >
                        <Check size={22} strokeWidth={3} />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  onClick={() => update((s) => { const e = s.exercises[ei]; const last = e.sets[e.sets.length - 1]; e.sets.push({ type: "normal", weight: last?.weight ?? null, reps: last?.reps ?? e.repMin, rir: null, done: false }); return s; })}
                  className="inline-flex h-9 items-center gap-1 rounded-pill bg-surface-2 px-3 text-sm font-medium"
                >
                  <Plus size={15} /> {L(lang, "סט", "Set")}
                </button>
                {ex.sets.length > 1 && (
                  <button onClick={() => update((s) => { s.exercises[ei].sets.pop(); return s; })} className="inline-flex h-9 items-center gap-1 rounded-pill px-3 text-sm text-muted">
                    <Minus size={15} /> {L(lang, "הסר סט", "Remove set")}
                  </button>
                )}
                {ei < session.exercises.length - 1 && (
                  <button onClick={() => update((s) => { s.exercises[ei].superset = !s.exercises[ei].superset; return s; })} aria-pressed={ex.superset} className={`inline-flex h-9 items-center gap-1 rounded-pill px-3 text-sm ${ex.superset ? "bg-protein-soft font-medium text-protein" : "text-muted"}`}>
                    <Link2 size={15} /> {L(lang, "סופרסט עם הבא", "Superset with next")}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <button onClick={() => setAdding(true)} className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-card border border-dashed border-line font-medium text-muted">
        <Plus size={18} /> {L(lang, "הוספת תרגיל", "Add exercise")}
      </button>

      {rest && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 shadow-nav backdrop-blur" role="timer" aria-live="off">
          <div className="mx-auto flex max-w-[560px] items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs text-muted">{restLeft > 0 ? L(lang, "מנוחה", "Rest") : L(lang, "קדימה, לסט הבא", "Next set — go")}</div>
              <div className="num ltr text-[40px]">{fmt(restLeft)}</div>
              <div className="h-1.5 overflow-hidden rounded-pill bg-surface-2" dir="ltr">
                <div className="h-full bg-coral transition-all" style={{ width: `${Math.max(0, Math.min(100, (restLeft / rest.total) * 100))}%` }} />
              </div>
            </div>
            <button onClick={() => setRest((r) => (r ? { ...r, until: r.until - 15000 } : r))} className="h-11 rounded-[12px] bg-surface-2 px-3 text-sm font-semibold ltr">−15</button>
            <button onClick={() => setRest((r) => (r ? { until: r.until + 15000, total: r.total + 15 } : r))} className="h-11 rounded-[12px] bg-surface-2 px-3 text-sm font-semibold ltr">+15</button>
            <button onClick={() => setRest(null)} className="h-11 rounded-[12px] bg-ink px-3 text-sm font-semibold text-paper">{L(lang, "דלג", "Skip")}</button>
          </div>
        </div>
      )}

      <AddExerciseSheet
        lang={lang}
        open={adding}
        onClose={() => setAdding(false)}
        onAdd={async (ex) => {
          setAdding(false);
          let prefill: { exercises: Array<Omit<Ex, "sets" | "superset"> & { sets: number }> } | null = null;
          try {
            prefill = await (await fetch(`/api/workouts/prefill?exercises=${encodeURIComponent(ex.name)}`)).json();
          } catch {}
          const p = prefill?.exercises?.[0];
          const base = p ?? { name: ex.name, exerciseId: ex.id, repMin: 8, repMax: 12, rest: 90, equipment: ex.equipment, lastDate: null, last: [], advice: null, sets: 3 };
          update((s) => ({ ...s, exercises: [...s.exercises, { ...base, exerciseId: ex.id, superset: false, sets: buildSets(base, 3) }] }));
        }}
      />

      <Sheet open={finishing} onClose={() => setFinishing(false)} title={L(lang, "סיום האימון", "Finish workout")} closeLabel={L(lang, "סגירה", "Close")}>
        <FinishForm lang={lang} doneSets={stats.done} totalSets={stats.total} saving={saving} onFinish={finish} onDiscard={() => { localStorage.removeItem(STORE); router.push("/workout"); }} />
      </Sheet>
    </main>
  );
}

function FinishForm({ lang, doneSets, totalSets, saving, onFinish, onDiscard }: { lang: Lang; doneSets: number; totalSets: number; saving: boolean; onFinish: (f: number | null) => void; onDiscard: () => void }) {
  const [feeling, setFeeling] = useState<number | null>(null);
  const labels = lang === "he" ? ["קל מאוד", "קל", "בינוני", "קשה", "קשה מאוד"] : ["Very easy", "Easy", "Moderate", "Hard", "Very hard"];
  return (
    <div>
      <p className="text-sm text-muted">{L(lang, `בוצעו ${doneSets} מתוך ${totalSets} סטים. רק סטים שסומנו יישמרו.`, `${doneSets} of ${totalSets} sets done. Only checked sets are saved.`)}</p>
      <p className="mb-2 mt-4 font-semibold">{L(lang, "איך הרגיש האימון?", "How did it feel?")}</p>
      <div className="grid grid-cols-5 gap-1.5">
        {labels.map((l, i) => (
          <button key={l} onClick={() => setFeeling(i + 1)} aria-pressed={feeling === i + 1} className={`h-14 rounded-[12px] px-1 text-xs font-medium leading-tight ${feeling === i + 1 ? "bg-ink text-paper" : "bg-surface-2"}`}>
            {l}
          </button>
        ))}
      </div>
      <Button size="lg" className="mt-5 w-full" disabled={saving || doneSets === 0} onClick={() => onFinish(feeling)}>
        {saving ? L(lang, "שומר…", "Saving…") : L(lang, "שמירת האימון", "Save workout")}
      </Button>
      <button onClick={onDiscard} className="mt-2 h-10 w-full text-sm text-bad">{L(lang, "ביטול האימון בלי לשמור", "Discard without saving")}</button>
    </div>
  );
}

interface LibEx {
  id: string;
  name: string;
  muscle_groups: string | null;
  equipment: string | null;
}

function AddExerciseSheet({ lang, open, onClose, onAdd }: { lang: Lang; open: boolean; onClose: () => void; onAdd: (e: LibEx) => void }) {
  const [list, setList] = useState<LibEx[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!open || list.length) return;
    fetch("/api/exercises").then((r) => r.json() as Promise<{ exercises: LibEx[] }>).then((d: { exercises: LibEx[] }) => setList(d.exercises ?? [])).catch(() => {});
  }, [open, list.length]);
  const filtered = list.filter((e) => !q || e.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Sheet open={open} onClose={onClose} title={L(lang, "הוספת תרגיל", "Add exercise")} closeLabel={L(lang, "סגירה", "Close")}>
      <label className="mb-3 flex h-12 items-center gap-2 rounded-[14px] border border-line px-3">
        <Search size={18} className="text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L(lang, "חיפוש תרגיל", "Search exercises")} className="h-full flex-1 bg-transparent outline-none" />
      </label>
      <ul className="max-h-[50vh] overflow-y-auto">
        {filtered.map((e) => (
          <li key={e.id}>
            <button onClick={() => onAdd(e)} className="flex w-full items-center justify-between border-b border-line py-3 text-start">
              <span className="font-medium">{e.name}</span>
              <Plus size={18} className="text-coral-strong" />
            </button>
          </li>
        ))}
        {q.trim().length >= 2 && !filtered.some((e) => e.name === q.trim()) && (
          <li>
            <button
              onClick={async () => {
                const res = await fetch("/api/exercises", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: q.trim() }) });
                if (res.ok) {
                  const d = (await res.json()) as { id: string };
                  onAdd({ id: d.id, name: q.trim(), muscle_groups: null, equipment: null });
                }
              }}
              className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-surface-2 text-sm font-medium"
            >
              <Plus size={16} /> {L(lang, `תרגיל חדש: "${q.trim()}"`, `New exercise: "${q.trim()}"`)}
            </button>
          </li>
        )}
      </ul>
    </Sheet>
  );
}
