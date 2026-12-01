// "Pilot" — FitPilot's coach character: a sage squircle with coral
// aviator goggles. Small, friendly, adult — used wherever the coach speaks.
export type PilotMood = "happy" | "focus" | "cheer" | "think" | "calm";

export function Pilot({ size = 44, mood = "happy", className = "" }: { size?: number; mood?: PilotMood; className?: string }) {
  const eyes =
    mood === "cheer" ? (
      <>
        <path d="M18.5 31.5 Q22 27 25.5 31.5" stroke="rgb(var(--ink))" strokeWidth="2.6" fill="none" strokeLinecap="round" />
        <path d="M38.5 31.5 Q42 27 45.5 31.5" stroke="rgb(var(--ink))" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      </>
    ) : mood === "focus" ? (
      <>
        <rect x="19" y="29" width="6" height="2.6" rx="1.3" fill="rgb(var(--ink))" />
        <rect x="39" y="29" width="6" height="2.6" rx="1.3" fill="rgb(var(--ink))" />
      </>
    ) : mood === "think" ? (
      <>
        <circle cx="24" cy="28.5" r="2.6" fill="rgb(var(--ink))" />
        <circle cx="44" cy="28.5" r="2.6" fill="rgb(var(--ink))" />
      </>
    ) : (
      <>
        <circle cx="22.5" cy="30" r="2.8" fill="rgb(var(--ink))" />
        <circle cx="42.5" cy="30" r="2.8" fill="rgb(var(--ink))" />
      </>
    );
  const mouth =
    mood === "cheer" ? (
      <path d="M24 44 Q32 53 40 44 Z" fill="white" />
    ) : mood === "focus" || mood === "calm" ? (
      <path d="M26 46 Q32 48.5 38 46" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" />
    ) : mood === "think" ? (
      <circle cx="35" cy="46.5" r="2.4" fill="white" />
    ) : (
      <path d="M24 44.5 Q32 51 40 44.5" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" />
    );
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true">
      <line x1="32" y1="5" x2="32" y2="12" stroke="rgb(var(--sage))" strokeWidth="3" strokeLinecap="round" />
      <circle cx="32" cy="5" r="3.4" fill="rgb(var(--coral))" />
      <rect x="6" y="11" width="52" height="48" rx="19" fill="rgb(var(--sage))" />
      <circle cx="15" cy="42" r="3.4" fill="rgb(var(--coral))" opacity=".35" />
      <circle cx="49" cy="42" r="3.4" fill="rgb(var(--coral))" opacity=".35" />
      <path d="M12 30 h40" stroke="rgb(var(--coral))" strokeWidth="4" strokeLinecap="round" />
      <circle cx="22.5" cy="30" r="8" fill="white" stroke="rgb(var(--coral))" strokeWidth="3.4" />
      <circle cx="42.5" cy="30" r="8" fill="white" stroke="rgb(var(--coral))" strokeWidth="3.4" />
      {eyes}
      {mouth}
    </svg>
  );
}
