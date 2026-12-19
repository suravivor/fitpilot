import { hebrewDayPart } from "./time";

/** Greeting for a local time of day (minutes since local midnight). One function for server and device. */
export function greetingText(minutes: number, name: string | null, lang: "he" | "en"): string {
  const part = hebrewDayPart(minutes);
  const n = name ? ` ${name}` : "";
  const he = { morning: "בוקר טוב", noon: "צהריים טובים", afternoon: "אחר צהריים טובים", evening: "ערב טוב", night: "לילה טוב" }[part];
  const en = { morning: "Good morning", noon: "Good afternoon", afternoon: "Good afternoon", evening: "Good evening", night: "Good evening" }[part];
  return lang === "he" ? `${he}${n}` : `${en}${n}`;
}
