// Small helpers so every API route has the same auth check, validation and
// error shape — and an unexpected exception becomes a logged 500 with a
// stable error code instead of an HTML error page the client can't parse.
import { NextResponse } from "next/server";
import type { z } from "zod";
import { getViewer, type Viewer } from "./viewer";

export function json(data: unknown, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(data, { status, headers: { "cache-control": "no-store", ...headers } });
}

export function fail(error: string, status = 400, extra?: Record<string, unknown>) {
  return json({ error, ...extra }, status);
}

export class HttpError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

export async function readJson<S extends z.ZodTypeAny>(req: Request, schema: S): Promise<z.output<S>> {
  const body = await req.json().catch(() => {
    throw new HttpError(400, "INVALID_JSON");
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, `INVALID_INPUT${issue ? `:${issue.path.join(".")}` : ""}`);
  }
  return parsed.data as z.output<S>;
}

type Ctx<P> = { viewer: Viewer; req: Request; params: P };

/** Wrap an authenticated route handler. */
export function withViewer<P = Record<string, string>>(fn: (ctx: Ctx<P>) => Promise<Response>) {
  return async (req: Request, routeCtx?: { params?: P }): Promise<Response> => {
    try {
      const viewer = await getViewer();
      if (!viewer) return fail("UNAUTHENTICATED", 401);
      return await fn({ viewer, req, params: (routeCtx?.params ?? {}) as P });
    } catch (e) {
      return handleError(e);
    }
  };
}

export function handleError(e: unknown): Response {
  if (e instanceof HttpError) return fail(e.code, e.status);
  console.error("[api] unhandled", e);
  return fail("SERVER_ERROR", 500);
}
