// Tool registry: names, scopes, methods and input schemas. Kept free of
// session/runtime imports so it can be tested and documented in isolation.
import { z } from "zod";
import type { ToolCtx } from "./context";
import { READ_TOOLS, type ReadTool } from "./read-tools";
import { listProposalsForToken, proposalSchemas, publicProposal, type ProposalKind } from "./proposals";
import type { Scope } from "./scopes";

export interface ProposeTool {
  name: string;
  scope: Scope;
  method: "POST";
  kind: ProposalKind;
  summary: string;
  input: z.ZodTypeAny;
  /** Maps a focused tool's input (e.g. "fix amount") to the stored proposal payload. */
  toPayload?: (input: never) => { clientRequestId: string };
}

/** Coordination-only tools: they write to the activity log, never to user data. */
export interface ReportTool {
  name: string;
  scope: Scope;
  method: "POST";
  summary: string;
  input: z.ZodTypeAny;
}

export const DELIVERY_TOPICS = ["morning_brief", "evening_summary", "protein", "water", "workout", "weigh_in", "checkin", "meal_log", "calories", "missed_workout", "quiet_check", "progress", "plateau"] as const;
export const REPORT_TOOLS: ReportTool[] = [
  {
    name: "report_delivery",
    scope: "report:delivery",
    method: "POST",
    summary: "Record that you already delivered a reminder/recommendation to the user (e.g. on WhatsApp) so FitPilot's coach does not repeat it — by topic for today, and exactly by eventId when you have one. Optionally pass the user's answer (outcome accepted|rejected). Changes no diary data.",
    input: z
      .object({
        topic: z.enum([...DELIVERY_TOPICS, "recommendation"] as [string, ...string[]]),
        channel: z.enum(["whatsapp", "other"]).default("whatsapp"),
        // The coach event's id from coordination.toDeliver / coordination.recommendations (shared with app and Push).
        eventId: z.string().trim().min(3).max(80).regex(/^[a-z_]+:[A-Za-z0-9:_-]+$/).optional(),
        // The user's answer to a recommendation. "done" is never self-reported: FitPilot measures it from the data.
        outcome: z.enum(["accepted", "rejected"]).optional(),
      })
      .strict(),
  },
];

const fixAmountInput = z
  .object({
    clientRequestId: z.string().min(8).max(64),
    entryId: z.string().min(3).max(64),
    grams: z.number().positive().max(5000).optional(),
    unitCount: z.number().positive().max(100).optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((x) => x.grams != null || x.unitCount != null, { message: "grams or unitCount required" });
const moveInput = z.object({
  clientRequestId: z.string().min(8).max(64),
  entryId: z.string().min(3).max(64),
  mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]),
  reason: z.string().trim().max(200).optional(),
});

export const PROPOSE_TOOLS: ProposeTool[] = [
  { name: "propose_meal", scope: "propose:meal", method: "POST", kind: "meal", input: proposalSchemas.meal, summary: "Propose a new meal. Always send mealSlot (and date if not today). Saved at once when the user confirmed these exact values in chat (confirmedInChat: true); otherwise — and for uncertain photo estimates or a similar entry already logged — the user decides in FitPilot. Mark each item's origin (database/reported/photo_estimate/text_estimate)." },
  { name: "propose_water", scope: "propose:water", method: "POST", kind: "water", input: proposalSchemas.water, summary: "Add water (ml) the user reported. Saved at once as the user's own report (undoable in FitPilot)." },
  { name: "propose_weight", scope: "propose:weight", method: "POST", kind: "weight", input: proposalSchemas.weight, summary: "Propose a weigh-in (kg) and/or a waist measurement (waistCm) — e.g. answers to the weekly check-in. At least one is required. Saved at once as the user's own report, unless the weight jumps >3 kg or a same-day entry exists (then the user decides in FitPilot)." },
  { name: "propose_workout", scope: "propose:workout", method: "POST", kind: "workout", input: proposalSchemas.workout, summary: "Propose a completed workout (with sets, or a free-text summary with name/duration). Saved at once when the user confirmed it in chat (confirmedInChat: true); otherwise after approval in FitPilot." },
  {
    name: "propose_edit_entry",
    scope: "propose:edit",
    method: "POST",
    kind: "edit_entry",
    input: proposalSchemas.edit_entry,
    summary: "Propose a correction to ONE existing diary entry (entryId from get_meals): name, grams/unit, calories/macros/alcohol, or meal slot. Shown to the user as before/after; saved only after approval. No deletion, no date change.",
  },
  {
    name: "propose_fix_amount",
    scope: "propose:edit",
    method: "POST",
    kind: "edit_entry",
    input: fixAmountInput,
    summary: "Quick correction: change the amount of one entry (grams, or count of its unit). Values are recomputed by FitPilot. Saved only after approval.",
    toPayload: ((i: z.infer<typeof fixAmountInput>) => ({
      clientRequestId: i.clientRequestId,
      entryId: i.entryId,
      changes: i.grams != null ? { grams: i.grams } : { unitCount: i.unitCount },
      ...(i.reason ? { reason: i.reason } : {}),
    })) as never,
  },
  {
    name: "propose_move_entry",
    scope: "propose:edit",
    method: "POST",
    kind: "edit_entry",
    input: moveInput,
    summary: "Quick correction: move one entry to another meal of the same day. Saved only after approval.",
    toPayload: ((i: z.infer<typeof moveInput>) => ({ clientRequestId: i.clientRequestId, entryId: i.entryId, changes: { mealSlot: i.mealSlot }, ...(i.reason ? { reason: i.reason } : {}) })) as never,
  },
  {
    name: "propose_context",
    scope: "propose:context",
    method: "POST",
    kind: "context",
    input: proposalSchemas.context,
    summary: "Pass the coach a short, relevant fact from your conversation (constraint, upcoming event, preference, report), e.g. 'travelling Tue–Thu, hotel gym only'. Structured, max 200 chars; never a chat transcript. Optional domains (fitness, nutrition, sleep, water, or others), startsAt and endsAt (YYYY-MM-DD local, or ISO with offset; default validity 14 days). If EVERY domain is fitness/nutrition/sleep/water it is saved directly (approvalRequired=false); otherwise, or without domains, it waits for the user's approval. Never infer domains you were not told.",
  },
];

const getProposals: ReadTool = {
  name: "get_proposals",
  scope: "read:proposals",
  method: "GET",
  summary: "Status of proposals sent with this key (pending/approved/rejected/expired/failed).",
  input: z.object({ status: z.enum(["pending", "approved", "rejected", "expired", "failed", "auto_saved"]).optional(), limit: z.coerce.number().int().min(1).max(50).optional() }),
  async run(ctx: ToolCtx, i: { status?: string; limit?: number }) {
    const status = i.status === "expired" ? undefined : i.status;
    const rows = await listProposalsForToken(ctx.db, ctx.viewer.userId, ctx.token.id, status, i.limit ?? 20);
    const list = rows.map((r) => publicProposal(r, ctx.now));
    return { proposals: i.status ? list.filter((p) => p.status === i.status) : list };
  },
  text: ((d: { proposals: Array<{ kind: string; status: string; createdAt: string }> }) =>
    d.proposals.length
      ? d.proposals.map((p) => `${p.createdAt.slice(0, 16).replace("T", " ")} ${p.kind}: ${({ pending: "ממתין לאישור", approved: "אושר ונשמר", auto_saved: "נשמר אוטומטית (מדיניות תחומים)", rejected: "נדחה", expired: "פג תוקף", failed: "נכשל", approving: "בתהליך" } as Record<string, string>)[p.status] ?? p.status}`).join("\n")
      : "אין הצעות.") as (d: never) => string,
};

export const ALL_READ_TOOLS: ReadTool[] = [...READ_TOOLS, getProposals];
