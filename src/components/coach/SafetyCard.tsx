"use client";
// Shows the check-in's safety follow-up (draft 1 rules). Level 3: urgent, tap-to-call numbers (verified 2026-12-24:
// 101 Magen David Adom, 1201 ER"N, around the clock), the coach pauses until "I'm OK". Level 2: see a professional.
// Level 1: a gentle adjustment. No diagnosis, no blame.
import { useState } from "react";
import { Phone } from "lucide-react";
import { Button } from "../ui/Button";

export type SafetyResponse = { reason: string; level?: number; text: string; call: string | null };
export const CALL_LABEL: Record<string, string> = { "101": "חיוג למד\"א 101", "1201": "חיוג לער\"ן 1201" };

export default function SafetyCard({ level, responses, onCleared }: { level: number; responses: SafetyResponse[]; onCleared?: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!level || responses.length === 0) return null;
  const calls = [...new Set(responses.map((r) => r.call).filter(Boolean) as string[])];
  const tone = level >= 3 ? "border-2 border-bad bg-surface" : level === 2 ? "border border-coral-strong bg-surface" : "bg-sage-soft";
  return (
    <section role={level >= 3 ? "alert" : "status"} className={`space-y-3 rounded-card p-4 shadow-lift ${tone}`} data-testid={`safety-card-${level}`}>
      <h2 className="font-bold">{level >= 3 ? "חשוב — עכשיו" : level === 2 ? "כדאי להתייעץ עם איש מקצוע" : "התאמה קטנה לשבוע הזה"}</h2>
      <ul className="space-y-2 text-sm">
        {responses.map((r) => (
          <li key={r.reason}>{r.text}</li>
        ))}
      </ul>
      {calls.length > 0 && (
        <div className="grid gap-2">
          {calls.map((c) => (
            <a key={c} href={`tel:${c}`} className="flex min-h-12 items-center justify-center gap-2 rounded-[14px] bg-bad px-4 font-semibold text-white" data-testid={`call-${c}`}>
              <Phone size={18} /> {CALL_LABEL[c] ?? c}
            </a>
          ))}
        </div>
      )}
      {level >= 3 && (
        <>
          <p className="text-xs text-muted">המאמן עוצר תזכורות, המלצות אימון וגירעון עד שתסמנו שאתם בסדר.</p>
          <Button
            variant="secondary"
            className="w-full"
            disabled={busy}
            data-testid="safety-ok"
            onClick={async () => {
              setBusy(true);
              const r = await fetch("/api/coach/safety", { method: "DELETE" }).catch(() => null);
              setBusy(false);
              if (r?.ok) onCleared?.();
            }}
          >
            אני בסדר עכשיו
          </Button>
        </>
      )}
    </section>
  );
}
