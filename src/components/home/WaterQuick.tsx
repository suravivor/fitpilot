"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Droplet, Minus, Plus } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { toast } from "../ui/Toast";

export default function WaterQuick({ lang, water, goal }: { lang: Lang; water: number; goal: number }) {
  const router = useRouter();
  const [ml, setMl] = useState(water);
  const [, start] = useTransition();
  async function add(delta: number) {
    const next = Math.max(0, ml + delta);
    setMl(next);
    const res = await fetch("/api/habits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ addWaterMl: delta }) });
    if (!res.ok) {
      setMl(ml);
      toast(L(lang, "לא נשמר — נסה שוב", "Not saved — try again"), "error");
      return;
    }
    start(() => router.refresh());
  }
  const glasses = Math.round(goal / 250);
  const filled = Math.min(glasses, Math.round(ml / 250));
  return (
    <div id="water" className="mt-3 flex items-center gap-3 rounded-card bg-surface px-4 py-3 shadow-lift">
      <Droplet size={20} className="shrink-0 text-fat" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">
          {L(lang, "מים", "Water")} <span className="text-muted ltr">{(ml / 1000).toFixed(2).replace(/0$/, "")} / {(goal / 1000).toFixed(1)} L</span>
        </div>
        <div className="mt-1.5 flex gap-1" dir="ltr" aria-hidden="true">
          {Array.from({ length: glasses }).map((_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-pill ${i < filled ? "bg-fat" : "bg-fat-soft"}`} />
          ))}
        </div>
      </div>
      <button onClick={() => add(-250)} disabled={ml <= 0} aria-label={L(lang, "הורד כוס", "Remove a glass")} className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 disabled:opacity-40">
        <Minus size={18} />
      </button>
      <button onClick={() => add(250)} aria-label={L(lang, "הוסף כוס מים", "Add a glass")} className="grid h-10 w-10 place-items-center rounded-full bg-fat text-white">
        <Plus size={18} />
      </button>
    </div>
  );
}
