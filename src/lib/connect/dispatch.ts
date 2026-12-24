// One entry point for every assistant tool: enabled? → key → rate limit →
// scope → validation → tool → audit. Users are identified ONLY by the key.
import { markDelivered } from "@/lib/coach/claims";
import { getDb, getVar, runInBackground } from "@/lib/cf";
import { viewerFromUserId } from "@/lib/viewer";
import { countQueries } from "@/lib/d1-count";
import { connectEnabled } from "./config";
import { authenticate, consumeRate, hasScope, markUsedStatement } from "./auth";
import { auditStatement } from "./audit";
import { cerror, cjson, ctext } from "./http";
import { makeCtx } from "./context";
import { BRIEFING_VERSION } from "./guidance";
import { topicOf } from "@/lib/coach/coordination";
import { markChannel, respond } from "@/lib/coach/learning";
import { ALL_READ_TOOLS, PROPOSE_TOOLS, REPORT_TOOLS } from "./registry";
import { createProposal, ProposalValidationError, publicProposal } from "./proposals";
import { notifyProposal } from "./notify";

const MAX_BODY = 64 * 1024;

function queryObject(url: URL): Record<string, string> {
  const o: Record<string, string> = {};
  url.searchParams.forEach((v, k) => {
    if (k !== "format") o[k] = v;
  });
  return o;
}

export async function handleTool(req: Request, name: string): Promise<Response> {
  if (!connectEnabled()) return cerror("CONNECT_DISABLED", 404);
  const counted = countQueries(getDb());
  const db = counted.db;
  const debug = getVar("CONNECT_DEBUG") === "true";
  const withDebug = (res: Response) => {
    if (debug) res.headers.set("x-fitpilot-d1-queries", String(counted.count()));
    return res;
  };
  try {
    const auth = await authenticate(db, req);
    if (!auth.ok) return auth.status === 429 ? cerror("RATE_LIMITED", 429) : cerror("UNAUTHENTICATED", 401);
    const token = auth.token;
    const rate = await consumeRate(db, token.id);
    if (!rate.allowed) return withDebug(cerror("RATE_LIMITED", 429, { limitPerMinute: 60 }));

    const read = ALL_READ_TOOLS.find((t) => t.name === name);
    const propose = PROPOSE_TOOLS.find((t) => t.name === name);
    const report = REPORT_TOOLS.find((t) => t.name === name);
    const tool = read ?? propose ?? report;
    if (!tool) return withDebug(cerror("NOT_FOUND", 404));
    if (req.method !== tool.method) return withDebug(cerror("METHOD_NOT_ALLOWED", 405, { allowed: tool.method }));
    const base = { userId: token.userId, tokenId: token.id, tokenName: token.name, tool: name };
    if (!hasScope(token, tool.scope)) {
      await auditStatement(db, { ...base, kind: read ? "read" : report ? "report" : "propose", status: "error", detail: `missing scope ${tool.scope}` }).run();
      return withDebug(cerror("FORBIDDEN_SCOPE", 403, { required: tool.scope }));
    }
    const viewer = await viewerFromUserId(db, token.userId);
    if (!viewer) return cerror("UNAUTHENTICATED", 401);
    const ctx = makeCtx(db, viewer, token);
    const url = new URL(req.url);

    if (read) {
      const parsed = read.input.safeParse(queryObject(url));
      if (!parsed.success) return withDebug(cerror("VALIDATION", 400, { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }));
      const data = await read.run(ctx, parsed.data);
      const res =
        url.searchParams.get("format") === "text" && read.text
          ? ctext((read.text as (d: unknown) => string)(data))
          : cjson({ ok: true, tool: name, asOf: ctx.now.toISOString(), timezone: viewer.tz, briefingVersion: BRIEFING_VERSION, data }, 200, { "x-fitpilot-briefing-version": BRIEFING_VERSION });
      // Success: audit + "last successful use" in one batch (one D1 subrequest).
      await db.batch([auditStatement(db, { ...base, kind: "read", status: "ok" }), markUsedStatement(db, token.id)]);
      return withDebug(res);
    }

    // ---- report (coordination record only; no user data changes) ----
    if (report) {
      const body = await req.json().catch(() => null);
      const parsed = report.input.safeParse(body);
      if (!parsed.success) return withDebug(cerror("VALIDATION", 400, { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }));
      const d = parsed.data as { topic: string; channel: string; eventId?: string; outcome?: "accepted" | "rejected" };
      // An event id must belong to this user's own coach events (never another user's).
      const topic = d.eventId ? topicOf(d.eventId) ?? d.topic : d.topic;
      await db.batch([auditStatement(db, { ...base, kind: "delivery", status: "ok", detail: `${topic} via ${d.channel}${d.eventId ? ` eid=${d.eventId}` : ""}` }), markUsedStatement(db, token.id)]);
      let recommendation: string | null = null;
      if (d.eventId) {
        await markDelivered(db, viewer.userId, d.eventId, "assistant", new Date());
        await markChannel(db, viewer.userId, d.eventId, "assistant");
        if (d.outcome) recommendation = await respond(db, viewer.userId, { eventId: d.eventId }, d.outcome === "accepted" ? "accept" : "reject");
      }
      return withDebug(cjson({ ok: true, briefingVersion: BRIEFING_VERSION, recorded: { topic, channel: d.channel, eventId: d.eventId ?? null, recommendation } }, 201));
    }

    // ---- propose ----
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_BODY) return withDebug(cerror("VALIDATION", 413, { message: "body too large" }));
    const text = await req.text();
    if (text.length > MAX_BODY) return withDebug(cerror("VALIDATION", 413, { message: "body too large" }));
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return withDebug(cerror("VALIDATION", 400, { message: "invalid JSON" }));
    }
    const parsed = propose!.input.safeParse(body);
    if (!parsed.success) return withDebug(cerror("VALIDATION", 400, { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }));
    let outcome;
    try {
      const payload = propose!.toPayload ? propose!.toPayload(parsed.data as never) : (parsed.data as { clientRequestId: string });
      outcome = await createProposal(db, viewer, token.id, propose!.kind, payload);
    } catch (e) {
      if (e instanceof ProposalValidationError) {
        await auditStatement(db, { ...base, kind: "propose", status: "error", detail: e.code }).run();
        return withDebug(cerror(e.code === "UNMATCHED_ITEMS" ? "UNMATCHED_ITEMS" : "VALIDATION", 422, { reason: e.code, ...e.details }));
      }
      throw e;
    }
    if (outcome.kind === "conflict") {
      await auditStatement(db, { ...base, kind: "propose", status: "error", detail: "clientRequestId reused with different content" }).run();
      return withDebug(cerror("IDEMPOTENCY_CONFLICT", 409, { message: "clientRequestId already used with different content" }));
    }
    const autoSaved = outcome.row.status === "auto_saved";
    const pub = publicProposal(outcome.row);
    const SAVED_MSG: Record<string, string> = {
      auto_policy:
        "Saved to the coach's context under FitPilot's domain policy (fitness/nutrition/sleep/water), marked as coming from you, not as user-approved and not as a measurement. In effect from startsAt until endsAt.",
      chat_confirmed: "Saved: the user confirmed these values in the chat. Tell them it is logged and that they can undo or edit it in FitPilot.",
      self_reported: "Saved: the user's own reported number. Tell them it is logged and that they can undo it in FitPilot.",
    };
    const pendingMsg =
      pub.possibleDuplicates.length > 0
        ? "Pending: a similar entry already exists that day (see possibleDuplicates). The user chooses in FitPilot: replace it, merge into it, or add anyway. Nothing has been saved yet."
        : outcome.row.status === "failed"
          ? "Not saved: the write failed. Check proposal.error."
          : "Pending: the user must approve this inside FitPilot. Nothing has been saved yet. Check get_proposals for the result.";
    if (outcome.kind === "created") {
      await db.batch([auditStatement(db, { ...base, kind: "propose", status: "ok", detail: `${propose!.kind} ${autoSaved ? (pub.saveMode ?? "auto_saved") : outcome.row.status}` }), markUsedStatement(db, token.id)]);
      const pid = outcome.row.id;
      // Push goes out after the response; it never blocks or fails the proposal. Nothing to approve → no push.
      if (outcome.row.status === "pending") await runInBackground(notifyProposal(getDb(), token.userId, viewer.tz, pid).catch(() => undefined));
    }
    return withDebug(
      cjson(
        {
          ok: true,
          tool: name,
          duplicateRequest: outcome.kind === "existing",
          approvalRequired: outcome.row.status === "pending",
          message: autoSaved ? (SAVED_MSG[pub.saveMode ?? "auto_policy"] ?? SAVED_MSG.auto_policy) : pendingMsg,
          proposal: pub,
        },
        outcome.kind === "created" ? 201 : 200
      )
    );
  } catch (e) {
    console.error("[connect] tool error", name, e instanceof Error ? e.message : "unknown");
    return withDebug(cerror("INTERNAL", 500));
  }
}
