// Progress visuals. One bold element per screen: the calorie gauge.

const C = (r: number) => 2 * Math.PI * r;

/** 270° calorie gauge with the remaining number set large in condensed numerals. */
export function CalorieGauge({
  eaten,
  target,
  labels,
  size = 236,
}: {
  eaten: number;
  target: number;
  labels: { left: string; over: string; eaten: string; target: string; unit: string };
  size?: number;
}) {
  const stroke = 18;
  const r = (size - stroke) / 2;
  const circ = C(r);
  const arc = circ * 0.75; // 270°
  const pct = target > 0 ? Math.min(1, eaten / target) : 0;
  const over = target > 0 && eaten > target;
  const left = Math.round(target - eaten);
  const progress = arc * pct;
  const digits = Math.abs(left).toLocaleString("en-US").length;
  // Keep the number inside the ring even with a wide fallback font.
  const numSize = digits >= 5 ? Math.round(size * 0.24) : Math.round(size * 0.3);
  return (
    <div className="flex w-full flex-col items-center">
      <div className="relative max-w-full overflow-hidden" style={{ width: size, height: size * 0.9 }}>
        <svg width="100%" viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(135deg)" }} aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--line))" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${arc} ${circ}`} />
          {progress > 0 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={over ? "rgb(var(--bad))" : "rgb(var(--coral))"}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${progress} ${circ}`}
              style={{ transition: "stroke-dasharray .8s cubic-bezier(.2,.8,.2,1)" }}
            />
          )}
        </svg>
        <div className="absolute inset-x-[18%] inset-y-0 flex flex-col items-center justify-center pb-2" role="img" aria-label={`${Math.abs(left)} ${over ? labels.over : labels.left}`}>
          <span className={`num ltr ${over ? "text-bad" : "text-ink"}`} style={{ fontSize: numSize }}>{Math.abs(left).toLocaleString("en-US")}</span>
          <span className="mt-1 text-sm font-medium text-muted">{over ? labels.over : labels.left}</span>
        </div>
      </div>
      <div className="mt-1 flex w-full max-w-[300px] justify-between px-2 text-center">
        <div>
          <div className="num ltr text-[26px]">{Math.round(eaten).toLocaleString("en-US")}</div>
          <div className="text-xs text-muted">{labels.eaten}</div>
        </div>
        <div>
          <div className="num ltr text-[26px]">{Math.round(target).toLocaleString("en-US")}</div>
          <div className="text-xs text-muted">{labels.target}</div>
        </div>
      </div>
    </div>
  );
}

/** Protein — the hero macro — as a segmented bar (one segment ≈ 10 g). */
export function ProteinBar({ eaten, target, label, leftLabel, doneLabel }: { eaten: number; target: number; label: string; leftLabel: string; doneLabel: string }) {
  const step = target > 240 ? 20 : 10;
  const segments = Math.max(4, Math.min(26, Math.round(target / step)));
  const filled = target > 0 ? Math.min(segments, (eaten / target) * segments) : 0;
  const left = Math.max(0, Math.round(target - eaten));
  return (
    <div>
      <div className="mb-2 flex items-end justify-between">
        <div className="flex items-baseline gap-2">
          <span className="num ltr text-[40px] text-protein">{Math.round(eaten)}</span>
          <span className="text-sm text-muted ltr">/ {Math.round(target)} g</span>
        </div>
        <div className="text-end">
          <div className="text-sm font-semibold">{label}</div>
          <div className="text-xs text-muted">{left > 0 ? `${leftLabel} ${left}g` : doneLabel}</div>
        </div>
      </div>
      <div className="flex gap-[3px]" dir="ltr" aria-hidden="true">
        {Array.from({ length: segments }).map((_, i) => {
          const fill = Math.max(0, Math.min(1, filled - i));
          return (
            <div key={i} className="relative h-3 flex-1 overflow-hidden rounded-[3px] bg-protein-soft">
              <div className="absolute inset-y-0 left-0 bg-protein" style={{ width: `${fill * 100}%` }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MacroLine({ label, eaten, target, color, soft, leftLabel }: { label: string; eaten: number; target: number; color: string; soft: string; leftLabel: string }) {
  const pct = target > 0 ? Math.min(100, (eaten / target) * 100) : 0;
  const left = Math.round(target - eaten);
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted ltr">{left >= 0 ? `${left}g` : `+${-left}g`}</span>
      </div>
      <div className={`h-2 overflow-hidden rounded-pill ${soft}`} dir="ltr">
        <div className={`h-full rounded-pill ${color}`} style={{ width: `${pct}%`, transition: "width .6s ease" }} />
      </div>
      <div className="mt-1 text-[11px] text-muted">
        <span className="ltr">{Math.round(eaten)}/{Math.round(target)}g</span> {left >= 0 ? leftLabel : ""}
      </div>
    </div>
  );
}

export function Ring({ value, size = 40, stroke = 5, color = "rgb(var(--coral))", track = "rgb(var(--surface-2))", children }: { value: number; size?: number; stroke?: number; color?: string; track?: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const circ = C(r);
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        {v > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - v)} style={{ transition: "stroke-dashoffset .6s ease" }} />}
      </svg>
      {children && <div className="absolute inset-0 grid place-items-center">{children}</div>}
    </div>
  );
}
