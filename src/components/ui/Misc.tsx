import type { ReactNode } from "react";
import { Pilot, type PilotMood } from "./Pilot";

export function EmptyState({ title, body, action, mood = "happy" }: { title: string; body?: string; action?: ReactNode; mood?: PilotMood }) {
  return (
    <div className="flex flex-col items-center rounded-card border border-dashed border-line px-6 py-8 text-center">
      <Pilot size={52} mood={mood} />
      <h3 className="mt-3 font-semibold">{title}</h3>
      {body && <p className="mt-1 max-w-[30ch] text-sm text-muted">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-card bg-surface-2 ${className}`} />;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2.5 mt-7 flex items-center justify-between px-1">
      <h2 className="text-[17px] font-bold">{children}</h2>
      {action}
    </div>
  );
}

export function Card({ children, className = "", as: As = "div" }: { children: ReactNode; className?: string; as?: "div" | "section" | "article" }) {
  return <As className={`rounded-card bg-surface p-4 shadow-lift ${className}`}>{children}</As>;
}

export function ConfidenceBadge({ level, labels }: { level: "HIGH" | "MEDIUM" | "LOW"; labels: { HIGH: string; MEDIUM: string; LOW: string } }) {
  const cls = level === "HIGH" ? "bg-sage-soft text-sage" : level === "MEDIUM" ? "bg-carbs-soft text-warn" : "bg-coral-soft text-coral-strong";
  return <span className={`inline-flex h-6 items-center rounded-pill px-2.5 text-[11px] font-semibold ${cls}`}>{labels[level]}</span>;
}
