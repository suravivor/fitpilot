import { getVar } from "@/lib/cf";

/** Connect is OFF unless CONNECT_ENABLED is exactly "true". */
export function connectEnabled(raw: string | undefined = getVar("CONNECT_ENABLED")): boolean {
  return raw === "true";
}

export const PROPOSAL_TTL_HOURS = 24;
export const DEFAULT_TOKEN_DAYS = 90;
export const ALLOWED_TOKEN_DAYS = [7, 30, 90, 180] as const;
export const RATE_LIMIT_PER_MINUTE = 60;
export const MAX_ACTIVE_TOKENS = 10;
