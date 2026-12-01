// Small dependency-free SVG charts. Time runs left→right in both languages.

export interface Point {
  x: string; // label (date)
  y: number | null;
}

export function LineChart({
  series,
  height = 180,
  goal,
  yUnit = "",
  fmtX = (s: string) => s.slice(5).split("-").reverse().join("/"),
}: {
  series: Array<{ points: Point[]; color: string; dots?: boolean; width?: number; dashed?: boolean }>;
  height?: number;
  goal?: number | null;
  yUnit?: string;
  fmtX?: (s: string) => string;
}) {
  const all = series.flatMap((s) => s.points.map((p) => p.y).filter((y): y is number => y != null));
  if (goal != null) all.push(goal);
  if (all.length === 0) return null;
  const n = Math.max(...series.map((s) => s.points.length));
  let min = Math.min(...all);
  let max = Math.max(...all);
  const pad = Math.max(0.5, (max - min) * 0.15);
  min -= pad;
  max += pad;
  const W = 340;
  const H = height;
  const L = 34,
    R = 8,
    T = 10,
    B = 22;
  const x = (i: number) => L + (n <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + ((max - v) * (H - T - B)) / (max - min || 1);
  const ticks = [max - pad, (max + min) / 2, min + pad];
  const labels = series[0]?.points ?? [];
  const idx = n > 1 ? [0, Math.floor((n - 1) / 2), n - 1] : [0];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" direction="ltr" role="img">
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="rgb(var(--line))" strokeDasharray="3 4" />
          <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="rgb(var(--muted))">
            {t.toFixed(t >= 100 ? 0 : 1)}
            {yUnit}
          </text>
        </g>
      ))}
      {goal != null && <line x1={L} x2={W - R} y1={y(goal)} y2={y(goal)} stroke="rgb(var(--sage))" strokeWidth="1.5" strokeDasharray="6 4" />}
      {series.map((s, si) => {
        const pts = s.points.map((p, i) => (p.y == null ? null : [x(i), y(p.y)] as const)).filter(Boolean) as Array<readonly [number, number]>;
        const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
        return (
          <g key={si}>
            {pts.length > 1 && <path d={d} fill="none" stroke={s.color} strokeWidth={s.width ?? 2.5} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? "4 4" : undefined} />}
            {(s.dots || pts.length === 1) && pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={2.6} fill={s.color} opacity={s.dots ? 0.55 : 1} />)}
          </g>
        );
      })}
      {idx.map((i) =>
        labels[i] ? (
          <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize="10" fill="rgb(var(--muted))">
            {fmtX(labels[i].x)}
          </text>
        ) : null
      )}
    </svg>
  );
}

export function Bars({
  data,
  target,
  height = 120,
  color = "rgb(var(--coral))",
  overColor = "rgb(var(--bad))",
  fmtX,
}: {
  data: Array<{ x: string; y: number | null; muted?: boolean }>;
  target?: number | null;
  height?: number;
  color?: string;
  overColor?: string;
  fmtX: (s: string) => string;
}) {
  const vals = data.map((d) => d.y ?? 0);
  const max = Math.max(1, ...vals, (target ?? 0) * 1.15);
  const W = 340,
    H = height,
    B = 18,
    T = 6;
  const bw = (W / data.length) * 0.58;
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" direction="ltr" role="img">
      {target ? <line x1="0" x2={W} y1={y(target)} y2={y(target)} stroke="rgb(var(--ink))" strokeOpacity=".35" strokeDasharray="4 4" /> : null}
      {data.map((d, i) => {
        const cx = (i + 0.5) * (W / data.length);
        const v = d.y ?? 0;
        const over = target ? v > target * 1.08 : false;
        return (
          <g key={i}>
            <rect x={cx - bw / 2} y={T} width={bw} height={H - T - B} rx={bw / 3} fill="rgb(var(--surface-2))" />
            {v > 0 && <rect x={cx - bw / 2} y={y(v)} width={bw} height={H - B - y(v)} rx={bw / 3} fill={over ? overColor : color} opacity={d.muted ? 0.45 : 1} />}
            <text x={cx} y={H - 4} textAnchor="middle" fontSize="10" fill="rgb(var(--muted))">
              {fmtX(d.x)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
