// Which assistant context is saved without in-app approval, and its validity window.
//
// Policy (user decision 2026-12-07): context whose EVERY declared domain is one of
// fitness / nutrition / sleep / water is saved directly, marked as coming from the
// assistant (never as user-approved). Anything else — no domains, an empty list, an
// unknown value, or a mix with any other domain — stays on the existing approval path.
// Domains are never inferred from the free text.
import { isValidDateStr, localMidnightUtc, addDays } from "@/lib/time";

export const AUTO_SAVE_DOMAINS = ["fitness", "nutrition", "sleep", "water"] as const;
export const DEFAULT_CONTEXT_DAYS = 14;

export interface ContextFields {
  domains?: string[];
  startsAt?: string;
  endsAt?: string;
}

/** True only when domains is a non-empty list and every entry is an exact allowed value. */
export function autoSaveEligible(c: ContextFields): boolean {
  if (!Array.isArray(c.domains) || c.domains.length === 0) return false;
  return c.domains.every((d) => (AUTO_SAVE_DOMAINS as readonly string[]).includes(d));
}

/** A request that uses any of the 0015 fields. Requests without them behave exactly as before. */
export function isStructured(c: ContextFields): boolean {
  return c.domains !== undefined || c.startsAt !== undefined || c.endsAt !== undefined;
}

/** 'YYYY-MM-DD' (user's local day) or an ISO date-time with Z/offset. */
export function isContextInstant(s: string): boolean {
  if (isValidDateStr(s)) return true;
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(s) && !Number.isNaN(Date.parse(s));
}

export class ContextDatesError extends Error {
  constructor() {
    super("INVALID_DATES");
  }
}

/**
 * Resolves the validity window to ISO UTC.
 * - startsAt: given (a local date = that day's local midnight) or the receive time.
 * - endsAt (exclusive): given (a local date = the END of that day, i.e. next local midnight)
 *   or startsAt + 14 days. Must be later than startsAt.
 */
export function resolveWindow(c: ContextFields, receivedAt: Date, tz: string): { startsAt: string; endsAt: string } {
  const toInstant = (s: string, endOfDay: boolean) =>
    isValidDateStr(s) ? localMidnightUtc(endOfDay ? addDays(s, 1) : s, tz) : new Date(s);
  const start = c.startsAt ? toInstant(c.startsAt, false) : receivedAt;
  const end = c.endsAt ? toInstant(c.endsAt, true) : new Date(start.getTime() + DEFAULT_CONTEXT_DAYS * 86400_000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) throw new ContextDatesError();
  return { startsAt: start.toISOString(), endsAt: end.toISOString() };
}
