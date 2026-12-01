"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { LineChart } from "../ui/Charts";
import { Sheet } from "../ui/Sheet";
import { Stepper } from "../ui/Stepper";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Segmented";
import { toast } from "../ui/Toast";

const TYPES = ["waist", "hip", "chest", "arm", "thigh", "neck"] as const;
const LABEL: Record<string, { he: string; en: string }> = {
  waist: { he: "מותניים", en: "Waist" },
  hip: { he: "אגן", en: "Hips" },
  chest: { he: "חזה", en: "Chest" },
  arm: { he: "זרוע", en: "Arm" },
  thigh: { he: "ירך", en: "Thigh" },
  neck: { he: "צוואר", en: "Neck" },
};

export default function MeasurementsSection({ lang, measurements }: { lang: Lang; measurements: Array<{ type: string; value: number; date: string }> }) {
  const router = useRouter();
  const present = TYPES.filter((t) => measurements.some((m) => m.type === t));
  const [type, setType] = useState<string>(present[0] ?? "waist");
  const [open, setOpen] = useState(false);
  const [newType, setNewType] = useState<string>("waist");
  const [val, setVal] = useState(80);
  const series = useMemo(() => measurements.filter((m) => m.type === type).sort((a, b) => a.date.localeCompare(b.date)), [measurements, type]);
  const last = series[series.length - 1];
  const first = series[0];
  return (
    <section className="mt-7" aria-label={L(lang, "היקפים", "Measurements")}>
      <div className="mb-2.5 flex items-center justify-between px-1">
        <h2 className="text-[17px] font-bold">{L(lang, "היקפים", "Measurements")}</h2>
        <button onClick={() => setOpen(true)} className="inline-flex h-9 items-center gap-1 rounded-pill bg-surface px-3 text-sm font-medium shadow-lift">
          <Plus size={15} /> {L(lang, "מדידה", "Measure")}
        </button>
      </div>
      <div className="rounded-card bg-surface p-4 shadow-lift">
        {present.length === 0 ? (
          <p className="text-sm text-muted">{L(lang, "היקף מותניים פעם בשבוע-שבועיים הוא מדד מצוין להתקדמות, במיוחד כשהמשקל תקוע.", "Waist every week or two is a great progress marker, especially when weight stalls.")}</p>
        ) : (
          <>
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {present.map((t) => (
                <Chip key={t} active={type === t} onClick={() => setType(t)}>{LABEL[t][lang]}</Chip>
              ))}
            </div>
            <div className="mt-3 flex items-baseline gap-3">
              <span className="num ltr text-[40px]">{last?.value}</span>
              <span className="text-sm text-muted">{L(lang, 'ס"מ', "cm")}</span>
              {first && last && first !== last && <span className="text-sm text-muted ltr">({last.value - first.value > 0 ? "+" : ""}{Math.round((last.value - first.value) * 10) / 10})</span>}
            </div>
            {series.length >= 2 && <LineChart series={[{ points: series.map((m) => ({ x: m.date, y: m.value })), color: "rgb(var(--fat))", dots: true }]} height={140} />}
          </>
        )}
      </div>
      <Sheet open={open} onClose={() => setOpen(false)} title={L(lang, "מדידה חדשה", "New measurement")} closeLabel={L(lang, "סגירה", "Close")}>
        <div className="mb-4 flex flex-wrap gap-2">
          {TYPES.map((t) => (
            <Chip key={t} active={newType === t} onClick={() => setNewType(t)}>{LABEL[t][lang]}</Chip>
          ))}
        </div>
        <Stepper value={val} onChange={setVal} step={0.5} decimals={1} min={10} max={250} unit={L(lang, 'ס"מ', "cm")} size="lg" />
        <Button
          size="lg"
          className="mt-5 w-full"
          onClick={async () => {
            const res = await fetch("/api/measurements", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: newType, valueCm: val }) });
            if (!res.ok) return toast(L(lang, "לא נשמר", "Not saved"), "error");
            toast(L(lang, "נשמר", "Saved"));
            setOpen(false);
            setType(newType);
            router.refresh();
          }}
        >
          {L(lang, "שמירה", "Save")}
        </Button>
      </Sheet>
    </section>
  );
}
