// Where to go after signing in. Open-redirect safe by construction: only an exact
// match against a short allowlist of internal paths is accepted; everything else
// (protocol-relative //x, backslashes, encoded forms, schemes, absolute URLs,
// control characters, unknown paths) falls back to "/".
export const NEXT_ALLOWLIST = ["/connect", "/settings/assistants", "/"] as const;

export function safeNext(raw: string | null | undefined): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64) return "/";
  let v = raw;
  try {
    v = decodeURIComponent(raw);
  } catch {
    return "/";
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(v)) return "/";
  return (NEXT_ALLOWLIST as readonly string[]).includes(v) ? v : "/";
}
