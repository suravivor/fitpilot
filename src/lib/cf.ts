// Thin wrapper around @cloudflare/next-on-pages' getRequestContext, so the
// rest of the app imports bindings from one place instead of the package
// directly. Keeping this isolated also makes it easy to stub in tests.
import { getRequestContext } from "@cloudflare/next-on-pages";

export function getEnv(): CloudflareEnv {
  return getRequestContext().env as unknown as CloudflareEnv;
}

export function getDb(): D1Database {
  return getEnv().DB;
}

export function getAi(): Ai {
  return getEnv().AI;
}

/**
 * R2 bucket for meal photos. Optional: when the binding isn't configured
 * yet, photo analysis still works — the image just isn't kept.
 */
export function getPhotos(): R2Bucket | null {
  try {
    return getEnv().PHOTOS ?? null;
  } catch {
    return null;
  }
}

export function getVar(name: keyof CloudflareEnv): string | undefined {
  try {
    const v = getEnv()[name];
    return typeof v === "string" && v.length > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Lets work continue after the response is sent (e.g. sending a push
 * notification) without making the user wait. Falls back to awaiting.
 */
export async function runInBackground(p: Promise<unknown>): Promise<void> {
  try {
    getRequestContext().ctx.waitUntil(p);
  } catch {
    await p.catch(() => {});
  }
}
