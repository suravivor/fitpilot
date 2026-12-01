"use client";
import { Minus, Plus } from "lucide-react";

export function Stepper({
  value,
  onChange,
  step = 1,
  min = 0,
  max = 100000,
  unit,
  label,
  decimals = 0,
  size = "md",
}: {
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
  label?: string;
  decimals?: number;
  size?: "md" | "lg";
}) {
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v * 10 ** decimals) / 10 ** decimals));
  const h = size === "lg" ? "h-14" : "h-11";
  return (
    <div className="flex items-center gap-2" dir="ltr">
      <button type="button" aria-label="−" onClick={() => onChange(clamp(value - step))} className={`grid ${h} w-11 shrink-0 place-items-center rounded-[12px] bg-surface-2 text-ink active:scale-95`}>
        <Minus size={18} />
      </button>
      <label className={`flex ${h} min-w-0 flex-1 items-center justify-center gap-1 rounded-[12px] border border-line bg-surface px-2`}>
        {label && <span className="sr-only">{label}</span>}
        <input
          type="number"
          inputMode={decimals ? "decimal" : "numeric"}
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (e.target.value === "") onChange(min);
            else if (Number.isFinite(v)) onChange(Math.min(max, Math.max(0, v)));
          }}
          onBlur={() => onChange(clamp(value))}
          className={`w-full min-w-0 bg-transparent text-center font-semibold outline-none ${size === "lg" ? "text-2xl" : "text-lg"}`}
        />
        {unit && <span className="shrink-0 text-sm text-muted">{unit}</span>}
      </label>
      <button type="button" aria-label="+" onClick={() => onChange(clamp(value + step))} className={`grid ${h} w-11 shrink-0 place-items-center rounded-[12px] bg-surface-2 text-ink active:scale-95`}>
        <Plus size={18} />
      </button>
    </div>
  );
}
