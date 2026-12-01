// Bilingual strings kept side by side (Hebrew first). Used by the 2.0 UI;
// the shared vocabulary still lives in src/i18n/{he,en}.ts.
export type Lang = "he" | "en";
export const L = (lang: Lang, he: string, en: string) => (lang === "he" ? he : en);

export function fmtNum(n: number, lang: Lang = "he"): string {
  return new Intl.NumberFormat(lang === "he" ? "he-IL" : "en-US", { maximumFractionDigits: 1 }).format(n);
}

export function fmtDate(dateStr: string, lang: Lang, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "he" ? "he-IL" : "en-US", { ...opts, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function newRequestId(): string {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return "r" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}
