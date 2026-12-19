// Response helpers for /api/connect/*: JSON, no caching, no CORS headers
// (closed by default: browsers on other origins cannot read responses).
export const NO_STORE = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };

export function cjson(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...NO_STORE, ...extra } });
}

export function ctext(text: string, status = 200): Response {
  return new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", ...NO_STORE } });
}

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN_SCOPE"
  | "VALIDATION"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "CONNECT_DISABLED"
  | "IDEMPOTENCY_CONFLICT"
  | "UNMATCHED_ITEMS"
  | "METHOD_NOT_ALLOWED"
  | "INTERNAL";

export function cerror(code: ErrorCode, status: number, details?: Record<string, unknown>): Response {
  return cjson({ ok: false, error: { code, ...(details ? { details } : {}) } }, status);
}

export const unauthorized = () => cerror("UNAUTHENTICATED", 401);
