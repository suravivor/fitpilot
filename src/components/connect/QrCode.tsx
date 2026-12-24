"use client";
// A QR code as SVG (qrcode-generator, MIT). Used for the short one-click link (/q#CODE) on a computer screen,
// so the phone that has WhatsApp can scan it. Dark modules on white, with a quiet zone, for reliable scanning.
import qrcode from "qrcode-generator";

export function qrModules(value: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

export default function QrCode({ value, size = 176, label }: { value: string; size?: number; label: string }) {
  const m = qrModules(value);
  const n = m.length;
  const q = 4; // quiet zone
  let d = "";
  m.forEach((row, r) => row.forEach((dark, c) => dark && (d += `M${c + q} ${r + q}h1v1h-1z`)));
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n + q * 2} ${n + q * 2}`} shapeRendering="crispEdges" className="rounded-[12px] bg-white" data-testid="qr">
      <rect width="100%" height="100%" fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
