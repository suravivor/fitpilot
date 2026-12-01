"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Trash2 } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { toast } from "../ui/Toast";

interface Item {
  id: string;
  name: string | null;
  date: string;
  duration: number | null;
  volume: number;
  sets: number;
  exercises: string[];
  detail: Array<{ name: string; reps: number | null; weight: number | null; type: string }>;
}

export default function WorkoutHistoryItem({ lang, w }: { lang: Lang; w: Item }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const grouped = w.exercises.map((name) => ({ name, sets: w.detail.filter((d) => d.name === name) }));
  return (
    <li className="rounded-card bg-surface shadow-lift">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 p-4 text-start">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{w.name ?? L(lang, "אימון", "Workout")}</div>
          <div className="text-xs text-muted">
            {w.date}
            {w.duration ? L(lang, ` · ${w.duration} דק׳`, ` · ${w.duration} min`) : ""} · {L(lang, `${w.sets} סטים`, `${w.sets} sets`)}
          </div>
        </div>
        <div className="text-end">
          <div className="num ltr text-[24px]">{w.volume.toLocaleString("en-US")}</div>
          <div className="text-[11px] text-muted">{L(lang, 'ק"ג נפח', "kg volume")}</div>
        </div>
        <ChevronDown size={18} className={`shrink-0 text-muted transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-line px-4 pb-4 pt-3">
          {grouped.map((g) => (
            <div key={g.name} className="mb-2.5">
              <div className="text-sm font-medium">{g.name}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {g.sets.map((s, i) => (
                  <span key={i} className={`rounded-pill px-2.5 py-1 text-xs ltr ${s.type === "warmup" ? "bg-surface-2 text-muted" : "bg-coral-soft text-ink"}`}>
                    {s.weight ?? 0}×{s.reps ?? 0}
                  </span>
                ))}
              </div>
            </div>
          ))}
          <button
            onClick={async () => {
              const res = await fetch(`/api/workouts/${w.id}`, { method: "DELETE" });
              if (res.ok) {
                toast(L(lang, "האימון נמחק", "Workout deleted"));
                router.refresh();
              } else toast(L(lang, "המחיקה נכשלה", "Delete failed"), "error");
            }}
            className="mt-1 inline-flex items-center gap-1.5 text-sm text-bad"
          >
            <Trash2 size={15} /> {L(lang, "מחיקת האימון", "Delete workout")}
          </button>
        </div>
      )}
    </li>
  );
}
