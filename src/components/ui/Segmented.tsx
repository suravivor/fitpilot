"use client";
import type { ReactNode } from "react";

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = "md",
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: ReactNode }>;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" className="flex gap-1 rounded-[14px] bg-surface-2 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded-[11px] font-medium transition ${size === "sm" ? "h-8 text-xs" : "h-10 text-sm"} ${
            value === o.value ? "bg-surface text-ink shadow-lift" : "text-muted"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ active, onClick, children, className = "" }: { active?: boolean; onClick?: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-pill px-3.5 text-sm font-medium transition ${
        active ? "bg-ink text-paper" : "bg-surface text-ink border border-line"
      } ${className}`}
    >
      {children}
    </button>
  );
}
