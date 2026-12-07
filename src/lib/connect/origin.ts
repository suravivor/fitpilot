// Same-origin guard for session-authenticated actions that create or change keys,
// and that approve/reject assistant proposals or coach target changes.
// Browsers send Origin on every same-origin POST/PATCH/DELETE fetch; a missing or
// foreign Origin is refused, so a third-party page cannot trigger key creation.
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(req.url).origin;
  } catch {
    return false;
  }
}
