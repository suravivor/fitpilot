"use client";
// Home-screen reminder of an URGENT (level 3) safety hold, with the tap-to-call numbers, until the user says they're OK.
import { useEffect, useState } from "react";
import SafetyCard, { type SafetyResponse } from "./SafetyCard";

export default function SafetyBanner() {
  const [hold, setHold] = useState<{ level: number; responses: SafetyResponse[] } | null>(null);
  useEffect(() => {
    fetch("/api/coach/safety", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ hold: { level: number; responses: SafetyResponse[] } | null }>) : { hold: null }))
      .then((d) => setHold(d.hold && d.hold.level >= 3 ? d.hold : null))
      .catch(() => {});
  }, []);
  if (!hold) return null;
  return (
    <div className="mb-4" data-testid="safety-banner">
      <SafetyCard level={hold.level} responses={hold.responses} onCleared={() => setHold(null)} />
    </div>
  );
}
