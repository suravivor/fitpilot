// Per-request context for assistant tools. Heavy reads (the daily snapshot)
// are computed once per request and shared between tools' helpers.
import type { Viewer } from "@/lib/viewer";
import { buildSnapshot, type Snapshot } from "@/lib/coach/snapshot";
import { buildExtras } from "@/lib/coach/engine";
import type { Extras } from "@/lib/coach/rules";
import type { AssistantToken } from "./auth";

export interface ToolCtx {
  db: D1Database;
  viewer: Viewer;
  token: AssistantToken;
  now: Date;
  snapshot(): Promise<Snapshot>;
  extras(): Promise<Extras>;
}

export function makeCtx(db: D1Database, viewer: Viewer, token: AssistantToken, now = new Date()): ToolCtx {
  let snap: Promise<Snapshot> | null = null;
  let ext: Promise<Extras> | null = null;
  const ctx: ToolCtx = {
    db,
    viewer,
    token,
    now,
    snapshot() {
      snap ??= buildSnapshot(db, { userId: viewer.userId, locale: viewer.locale, tz: viewer.tz, name: viewer.displayName, profile: viewer.profile }, now);
      return snap;
    },
    async extras() {
      ext ??= ctx.snapshot().then((s) => buildExtras(db, s));
      return ext;
    },
  };
  return ctx;
}
