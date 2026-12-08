// Proposals: the ONLY way an assistant can cause a write. A proposal is stored
// as pending; nothing reaches the diary until the user approves it inside
// FitPilot with a valid session. Allowed kinds: meal, water, weight, workout.
// One exception, decided by the user (2026-12-07): context whose every domain is
// fitness/nutrition/sleep/water is saved to coach memory directly (status auto_saved),
// marked as coming from the assistant. It never touches diary data, goals or plans.
import { applyEntry, changedFields, computeAfter, entryChangesSchema, EntryEditError, loadEntry, type EntrySnapshot } from "@/lib/entry-edit";
import { addMemory, memoryInsert, sameMemory, type MemoryMeta } from "@/lib/repo/coach";
import { autoSaveEligible, ContextDatesError, isContextInstant, isStructured, resolveWindow } from "./context-policy";
import { similarEntries } from "@/lib/food/duplicates";
import { getDiary } from "@/lib/repo/meals";
import { z } from "zod";
import { newId } from "@/lib/ids";
import { canonicalJson, sha256Hex } from "./crypto";
import { PROPOSAL_TTL_HOURS } from "./config";
import { logItemSchema, resolveItems, UnresolvedItemError } from "@/lib/food/resolve";
import { totalsOf } from "@/lib/repo/meals";
import { addBodyMeasurement, listWeightEntries } from "@/lib/db";
import { getHabits } from "@/lib/repo/coach";
import { FutureDateError, logMeal, logWater, logWeight, logWorkout, workoutSetSchema, type Actor } from "@/lib/logging";
import { isValidDateStr, todayLocal } from "@/lib/time";

export type ProposalKind = "meal" | "water" | "weight" | "workout" | "edit_entry" | "context";
export const PROPOSAL_KINDS: ProposalKind[] = ["meal", "water", "weight", "workout", "edit_entry", "context"];

const clientRequestId = z.string().trim().min(8).max(64);
const localDate = z.string().refine((s) => isValidDateStr(s), "YYYY-MM-DD");

/**
 * Where an item's values come from. FitPilot keeps estimates flagged as estimates:
 * - database: values from FitPilot's food database (foodId from search_foods); quantity may still be estimated.
 * - reported: values the user stated explicitly.
 * - photo_estimate / text_estimate: the assistant's own estimate from a photo or a description.
 */
export const itemOrigin = z.enum(["database", "reported", "photo_estimate", "text_estimate"]);

const proposalMealItem = logItemSchema.extend({
  origin: itemOrigin,
  quantitySource: z.enum(["reported", "estimated"]).optional().default("reported"),
  confidence: z.enum(["HIGH", "MEDIUM", "LOW"]).optional(),
});

export const proposalSchemas = {
  meal: z
    .object({
      clientRequestId,
      date: localDate.optional(),
      mealSlot: z.enum(["breakfast", "lunch", "dinner", "snack"]).optional(),
      name: z.string().trim().max(80).optional(),
      items: z.array(proposalMealItem).min(1).max(30),
      note: z.string().trim().max(200).optional(),
    })
    .superRefine((v, ctx) => {
      v.items.forEach((it, i) => {
        if (it.origin === "database" && !it.foodId) ctx.addIssue({ code: "custom", path: ["items", i, "foodId"], message: "database items need foodId (use search_foods)" });
        if (it.origin !== "database" && !it.manual) ctx.addIssue({ code: "custom", path: ["items", i, "manual"], message: "non-database items need manual values" });
      });
    }),
  water: z.object({ clientRequestId, date: localDate.optional(), ml: z.number().int().min(50).max(3000) }),
  // Weigh-in and/or waist (Life Coach weekly event). At least one of the two (checked in preview).
  weight: z.object({ clientRequestId, date: localDate.optional(), kg: z.number().min(25).max(350).optional(), waistCm: z.number().min(40).max(250).optional() }),
  workout: z.object({
    clientRequestId,
    date: localDate.optional(),
    name: z.string().trim().max(80).optional(),
    planDayId: z.string().max(64).optional(),
    durationMinutes: z.number().int().min(0).max(600).optional(),
    feeling: z.number().int().min(1).max(5).optional(),
    notes: z.string().trim().max(500).optional(),
    // A free-text report ("ran 45 minutes") may have no sets; then a name or a duration is required.
    sets: z.array(workoutSetSchema).max(200).default([]),
  }).refine((w) => w.sets.length > 0 || !!w.name || (w.durationMinutes ?? 0) > 0, { message: "SETS_OR_SUMMARY_REQUIRED", path: ["sets"] }),
  // Fix ONE existing entry (task 3.3/3.4). Content + meal slot only; the date never changes.
  edit_entry: z.object({
    clientRequestId,
    entryId: z.string().min(3).max(64),
    changes: entryChangesSchema,
    reason: z.string().trim().max(200).optional(),
  }),
  // A constraint / upcoming event the coach should know (addendum: coach ↔ assistant).
  context: z.object({
    clientRequestId,
    type: z.enum(["constraint", "event", "preference", "report"]),
    text: z.string().trim().min(3).max(200),
    date: localDate.optional(),
    // 0015 (optional, backward compatible). Requests without them behave exactly as before.
    // domains decides the save path (fitness/nutrition/sleep/water only → saved directly; anything else → approval).
    domains: z.array(z.string().trim().min(1).max(32)).max(8).optional(),
    startsAt: z.string().refine(isContextInstant, "YYYY-MM-DD or ISO date-time with offset").optional(),
    endsAt: z.string().refine(isContextInstant, "YYYY-MM-DD or ISO date-time with offset").optional(),
  }),
} as const;

export type ProposalInput<K extends ProposalKind> = z.output<(typeof proposalSchemas)[K]>;

export interface ProposalRow {
  id: string;
  user_id: string;
  token_id: string;
  kind: ProposalKind;
  payload: string;
  payload_hash: string;
  preview: string;
  duplicates: string | null;
  client_request_id: string;
  status: "pending" | "approving" | "approved" | "rejected" | "expired" | "failed" | "auto_saved";
  result_entity_id: string | null;
  error: string | null;
  push_status: string | null;
  expires_at: string;
  decided_at: string | null;
  created_at: string;
}

const r1 = (n: number) => Math.round(n);

export class ProposalValidationError extends Error {
  constructor(public code: "UNMATCHED_ITEMS" | "FUTURE_DATE" | "EMPTY" | "ENTRY_NOT_FOUND" | "INCONSISTENT_MACROS" | "NO_CHANGES" | "CONFLICT" | "NOT_FOUND" | "INVALID_DATES", public details: Record<string, unknown>) {
    super(code);
  }
}

/** Server-computed preview (nutrition from FitPilot's own calculation) + possible duplicates. */
async function buildPreview(db: D1Database, a: Actor, kind: ProposalKind, input: unknown, now = new Date()) {
  const today = todayLocal(a.tz);
  if (kind === "meal") {
    const m = input as ProposalInput<"meal">;
    const date = m.date ?? today;
    if (date > today) throw new ProposalValidationError("FUTURE_DATE", {});
    let items;
    try {
      items = await resolveItems(db, a.userId, m.items);
    } catch (e) {
      if (e instanceof UnresolvedItemError) throw new ProposalValidationError("UNMATCHED_ITEMS", { item: e.itemName });
      throw e;
    }
    const totals = totalsOf([{ items }]);
    // Same rule as the in-app diary warning (lib/food/duplicates.ts).
    const similar = similarEntries(m.items.map((it) => ({ foodId: it.foodId ?? null, name: it.name })), await getDiary(db, a.userId, date), m.mealSlot);
    return {
      preview: {
        date,
        mealSlot: m.mealSlot ?? null,
        name: m.name ?? null,
        items: m.items.map((it, i) => ({
          name: it.name,
          grams: it.grams,
          origin: it.origin,
          quantitySource: it.quantitySource,
          calories: r1(items[i].calories_kcal),
          protein: Math.round(items[i].protein_g * 10) / 10,
          carbs: Math.round(items[i].carbs_g * 10) / 10,
          fat: Math.round(items[i].fat_g * 10) / 10,
        })),
        totals: { calories: r1(totals.calories), protein: r1(totals.protein), carbs: r1(totals.carbs), fat: r1(totals.fat) },
        note: m.note ?? null,
      },
      duplicates: similar.map((x) => ({ type: "meal", name: x.name, slot: x.slot, time: x.time })),
    };
  }
  if (kind === "edit_entry") {
    const e = proposalSchemas.edit_entry.parse(input);
    const before = await loadEntry(db, a.userId, e.entryId);
    if (!before) throw new ProposalValidationError("ENTRY_NOT_FOUND", {});
    let after;
    try {
      after = await computeAfter(db, a.userId, before, e.changes);
    } catch (err) {
      if (err instanceof EntryEditError) throw new ProposalValidationError(err.code, {});
      throw err;
    }
    return { preview: { entryId: e.entryId, date: before.date, before, after, changed: changedFields(before, after), reason: e.reason ?? null }, duplicates: [] };
  }
  if (kind === "context") {
    const c = proposalSchemas.context.parse(input);
    // Pre-0015 requests keep the exact preview shape they always had.
    if (!isStructured(c)) return { preview: { type: c.type, text: c.text, date: c.date ?? null }, duplicates: [] };
    let win;
    try {
      win = resolveWindow(c, now, a.tz);
    } catch (e) {
      if (e instanceof ContextDatesError) throw new ProposalValidationError("INVALID_DATES", { message: "endsAt must be later than startsAt" });
      throw e;
    }
    return {
      preview: { type: c.type, text: c.text, date: c.date ?? null, domains: c.domains ?? [], startsAt: win.startsAt, endsAt: win.endsAt, receivedAt: now.toISOString(), saveMode: autoSaveEligible(c) ? "auto_policy" : "approval" },
      duplicates: [],
    };
  }
  if (kind === "water") {
    const w = input as ProposalInput<"water">;
    const date = w.date ?? today;
    if (date > today) throw new ProposalValidationError("FUTURE_DATE", {});
    const h = (await getHabits(db, a.userId, date, date))[0];
    return { preview: { date, ml: w.ml, currentMl: h?.water_ml ?? 0 }, duplicates: [] };
  }
  if (kind === "weight") {
    const w = input as ProposalInput<"weight">;
    if (w.kg == null && w.waistCm == null) throw new ProposalValidationError("EMPTY", { message: "kg and/or waistCm is required" });
    const date = w.date ?? today;
    if (date > today) throw new ProposalValidationError("FUTURE_DATE", {});
    const entries = await listWeightEntries(db, a.userId, 30);
    const sameDay = w.kg != null ? entries.filter((e) => e.measured_at.slice(0, 10) === date) : [];
    const last = entries[0];
    const jump = last && w.kg != null ? Math.abs(w.kg - last.value_kg) : 0;
    const waist = await db
      .prepare(`SELECT value_cm, substr(measured_at, 1, 10) AS d FROM body_measurements WHERE user_id = ? AND measurement_type = 'waist' ORDER BY measured_at DESC LIMIT 1`)
      .bind(a.userId)
      .first<{ value_cm: number; d: string }>();
    const waistSameDay = w.waistCm != null && waist?.d === date ? [{ type: "waist", cm: waist.value_cm }] : [];
    return {
      preview: { date, kg: w.kg ?? null, previousKg: last?.value_kg ?? null, unusualChange: jump > 3, waistCm: w.waistCm ?? null, previousWaistCm: waist?.value_cm ?? null },
      duplicates: [...sameDay.map((e) => ({ type: "weight", kg: e.value_kg })), ...waistSameDay],
    };
  }
  const w = input as ProposalInput<"workout">;
  const date = w.date ?? today;
  if (date > today) throw new ProposalValidationError("FUTURE_DATE", {});
  const { results } = await db
    .prepare(`SELECT name, started_at FROM workouts WHERE user_id = ? AND status = 'COMPLETED' AND COALESCE(local_date, substr(started_at, 1, 10)) = ?`)
    .bind(a.userId, date)
    .all<{ name: string | null; started_at: string }>();
  const exercises = [...new Set(w.sets.map((s) => s.exerciseName))];
  return {
    preview: {
      date,
      name: w.name ?? null,
      durationMinutes: w.durationMinutes ?? null,
      feeling: w.feeling ?? null,
      exercises: exercises.map((n) => ({ name: n, sets: w.sets.filter((s) => s.exerciseName === n).map((s) => ({ reps: s.reps ?? null, weightKg: s.weightKg ?? null, type: s.setType })) })),
    },
    duplicates: (results ?? []).map((x) => ({ type: "workout", name: x.name, time: (x.started_at ?? "").slice(11, 16) })),
  };
}

export type CreateOutcome =
  | { kind: "created"; row: ProposalRow }
  | { kind: "existing"; row: ProposalRow }
  | { kind: "conflict" };

/** Validates, previews and stores a pending proposal. Same clientRequestId + same payload → existing; different payload → conflict. */
export async function createProposal(db: D1Database, a: Actor, tokenId: string, kind: ProposalKind, input: { clientRequestId: string }, now = new Date()): Promise<CreateOutcome> {
  const payloadJson = canonicalJson({ kind, ...input });
  const hash = await sha256Hex(payloadJson);
  const existing = await db
    .prepare(`SELECT * FROM assistant_proposals WHERE token_id = ? AND client_request_id = ?`)
    .bind(tokenId, input.clientRequestId)
    .first<ProposalRow>();
  if (existing) return existing.payload_hash === hash ? { kind: "existing", row: existing } : { kind: "conflict" };

  const { preview, duplicates } = await buildPreview(db, a, kind, input, now);
  const id = newId("prp");
  const expires = new Date(now.getTime() + PROPOSAL_TTL_HOURS * 3600_000).toISOString();
  try {
    if (kind === "context" && (preview as { saveMode?: string }).saveMode === "auto_policy") {
      // Domain policy: saved directly, in ONE atomic batch with its proposal record (status
      // auto_saved — never 'approved', which means the user approved it in-app).
      const c = proposalSchemas.context.parse(input);
      const pv = preview as { startsAt: string; endsAt: string };
      const meta: MemoryMeta = { startsAt: pv.startsAt, expiresAt: pv.endsAt, domains: c.domains, approval: "auto_policy", originTokenId: tokenId, proposalId: id, receivedAt: now.toISOString() };
      const text = contextText(c);
      const same = await sameMemory(db, a.userId, text, meta);
      const memId = same?.id ?? newId("mem");
      const stmts = [
        db
          .prepare(
            `INSERT INTO assistant_proposals (id, user_id, token_id, kind, payload, payload_hash, preview, duplicates, client_request_id, status, result_entity_id, decided_at, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto_saved', ?, ?, ?, ?)`
          )
          .bind(id, a.userId, tokenId, kind, JSON.stringify(input), hash, JSON.stringify(preview), JSON.stringify(duplicates), input.clientRequestId, memId, now.toISOString(), expires, now.toISOString()),
      ];
      if (!same) stmts.push(memoryInsert(db, memId, a.userId, memoryKind(c.type), text, "assistant", meta));
      await db.batch(stmts);
    } else {
    await db
      .prepare(
        `INSERT INTO assistant_proposals (id, user_id, token_id, kind, payload, payload_hash, preview, duplicates, client_request_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, a.userId, tokenId, kind, JSON.stringify(input), hash, JSON.stringify(preview), JSON.stringify(duplicates), input.clientRequestId, expires, now.toISOString())
      .run();
    }
  } catch (e) {
    // Two concurrent identical requests: the UNIQUE (token_id, client_request_id) decides.
    const again = await db.prepare(`SELECT * FROM assistant_proposals WHERE token_id = ? AND client_request_id = ?`).bind(tokenId, input.clientRequestId).first<ProposalRow>();
    if (again) return again.payload_hash === hash ? { kind: "existing", row: again } : { kind: "conflict" };
    throw e;
  }
  const row = (await db.prepare(`SELECT * FROM assistant_proposals WHERE id = ?`).bind(id).first<ProposalRow>())!;
  return { kind: "created", row };
}

/** Public shape for assistants and the UI (no internal user/token ids). */
export function publicProposal(p: ProposalRow, now = new Date()) {
  const status = p.status === "pending" && new Date(p.expires_at).getTime() <= now.getTime() ? "expired" : p.status;
  return {
    proposalId: p.id,
    kind: p.kind,
    status,
    clientRequestId: p.client_request_id,
    preview: JSON.parse(p.preview),
    possibleDuplicates: p.duplicates ? JSON.parse(p.duplicates) : [],
    createdAt: p.created_at,
    expiresAt: p.expires_at,
    decidedAt: p.decided_at,
    saved: p.status === "approved" || p.status === "auto_saved",
    // Who let it in: the user (in-app approval) or FitPilot's domain policy. Never conflated.
    saveMode: p.status === "auto_saved" ? "auto_policy" : p.status === "approved" ? "user_approved" : null,
    error: p.status === "failed" ? p.error : null,
  };
}

export type DecideOutcome =
  | { ok: true; status: "approved"; entityId: string | null }
  | { ok: true; status: "rejected" }
  | { ok: false; code: "NOT_FOUND" | "EXPIRED" | "ALREADY_DECIDED" | "INVALID" | "FAILED" | "CONFLICT"; detail?: string };

/**
 * Approve or reject — called ONLY from the user's authenticated session.
 * The status flip pending→approving is a single conditional UPDATE, so two
 * concurrent approvals cannot both execute. The stored payload is used as-is
 * (the approval request cannot modify it) and is re-validated before writing.
 */
export async function decideProposal(db: D1Database, a: Actor, proposalId: string, decision: "approve" | "reject", now = new Date()): Promise<DecideOutcome> {
  const nowIso = now.toISOString();
  if (decision === "reject") {
    const r = await db
      .prepare(`UPDATE assistant_proposals SET status = 'rejected', decided_at = ? WHERE id = ? AND user_id = ? AND status = 'pending'`)
      .bind(nowIso, proposalId, a.userId)
      .run();
    if (r.meta.changes === 1) return { ok: true, status: "rejected" };
    return explainNoChange(db, a, proposalId, now);
  }
  const claim = await db
    .prepare(`UPDATE assistant_proposals SET status = 'approving', decided_at = ? WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > ?`)
    .bind(nowIso, proposalId, a.userId, nowIso)
    .run();
  if (claim.meta.changes !== 1) return explainNoChange(db, a, proposalId, now);

  const p = (await db.prepare(`SELECT * FROM assistant_proposals WHERE id = ? AND user_id = ?`).bind(proposalId, a.userId).first<ProposalRow>())!;
  try {
    const entityId = await execute(db, a, p);
    await db.prepare(`UPDATE assistant_proposals SET status = 'approved', result_entity_id = ? WHERE id = ? AND status = 'approving'`).bind(entityId, p.id).run();
    return { ok: true, status: "approved", entityId };
  } catch (e) {
    const detail = e instanceof EntryEditError ? e.code : e instanceof ProposalValidationError || e instanceof UnresolvedItemError || e instanceof FutureDateError || e instanceof z.ZodError ? "INVALID_PAYLOAD" : "WRITE_FAILED";
    await db.prepare(`UPDATE assistant_proposals SET status = 'failed', error = ? WHERE id = ? AND status = 'approving'`).bind(detail, p.id).run();
    return { ok: false, code: detail === "CONFLICT" ? "CONFLICT" : detail === "INVALID_PAYLOAD" ? "INVALID" : "FAILED", detail };
  }
}

async function explainNoChange(db: D1Database, a: Actor, id: string, now: Date): Promise<DecideOutcome> {
  const p = await db.prepare(`SELECT status, expires_at FROM assistant_proposals WHERE id = ? AND user_id = ?`).bind(id, a.userId).first<{ status: string; expires_at: string }>();
  if (!p) return { ok: false, code: "NOT_FOUND" };
  if (p.status === "pending" && new Date(p.expires_at).getTime() <= now.getTime()) {
    await db.prepare(`UPDATE assistant_proposals SET status = 'expired' WHERE id = ? AND status = 'pending'`).bind(id).run();
    return { ok: false, code: "EXPIRED" };
  }
  return { ok: false, code: "ALREADY_DECIDED" };
}

/** Writes through the same functions the app's own screens use. */
async function execute(db: D1Database, a: Actor, p: ProposalRow): Promise<string | null> {
  const raw = JSON.parse(p.payload);
  if (p.kind === "edit_entry") {
    const e = proposalSchemas.edit_entry.parse(raw);
    const pv = JSON.parse(p.preview) as { before: EntrySnapshot; after: EntrySnapshot };
    // Writes exactly what the user saw, and only if the entry hasn't changed since (else CONFLICT).
    const r = await applyEntry(db, a.userId, e.entryId, pv.after, pv.before);
    return r.entryId;
  }
  if (p.kind === "context") {
    const c = proposalSchemas.context.parse(raw);
    if (!isStructured(c)) return addMemory(db, a.userId, memoryKind(c.type), contextText(c), "assistant");
    // Structured context approved in-app: same window as shown on the approval screen.
    const pv = JSON.parse(p.preview) as { startsAt: string; endsAt: string; receivedAt?: string };
    return addMemory(db, a.userId, memoryKind(c.type), contextText(c), "assistant", {
      startsAt: pv.startsAt,
      expiresAt: pv.endsAt,
      domains: c.domains,
      approval: "user",
      originTokenId: p.token_id,
      proposalId: p.id,
      receivedAt: pv.receivedAt ?? p.created_at,
    });
  }
  if (p.kind === "meal") {
    const m = proposalSchemas.meal.parse(raw);
    const anyPhoto = m.items.some((i) => i.origin === "photo_estimate");
    const anyText = m.items.some((i) => i.origin === "text_estimate");
    const { meal } = await logMeal(
      db,
      a,
      {
        clientRequestId: `cx_${p.id}`.slice(0, 64),
        date: m.date,
        mealSlot: m.mealSlot ?? null,
        name: m.name ?? null,
        source: anyPhoto ? "PHOTO_AI" : anyText ? "TEXT_AI" : "MANUAL",
        items: m.items.map(({ origin: _o, quantitySource: qs, confidence, ...it }) => ({
          ...it,
          estimated: it.estimated ?? qs === "estimated",
          confidence,
        })),
      },
      {
        estimates: m.items.map((i) =>
          i.origin === "photo_estimate" || i.origin === "text_estimate" ? { confidence: i.confidence ?? "LOW" } : i.quantitySource === "estimated" ? { confidence: i.confidence ?? "MEDIUM" } : null
        ),
      }
    );
    return meal.id;
  }
  if (p.kind === "water") {
    const w = proposalSchemas.water.parse(raw);
    await logWater(db, a, { date: w.date, addWaterMl: w.ml });
    return null;
  }
  if (p.kind === "weight") {
    const w = proposalSchemas.weight.parse(raw);
    let id: string | null = null;
    if (w.kg != null) id = (await logWeight(db, a, { valueKg: w.kg, measuredAt: w.date, note: "via assistant (approved)" })).entry.id;
    if (w.waistCm != null) {
      const date = w.date ?? todayLocal(a.tz);
      const m = await addBodyMeasurement(db, a.userId, "waist", w.waistCm, date);
      id ??= m.id;
    }
    return id;
  }
  const w = proposalSchemas.workout.parse(raw);
  const startedAt = w.date && w.date !== todayLocal(a.tz) ? `${w.date}T12:00:00.000Z` : undefined;
  const { id } = await logWorkout(db, a, {
    clientRequestId: `cx_${p.id}`.slice(0, 64),
    name: w.name ?? null,
    planDayId: w.planDayId ?? null,
    startedAt,
    durationMinutes: w.durationMinutes ?? null,
    feeling: w.feeling ?? null,
    notes: w.notes ?? null,
    sets: w.sets,
  });
  return id;
}

export async function listProposalsForToken(db: D1Database, userId: string, tokenId: string, status: string | undefined, limit: number) {
  const { results } = await db
    .prepare(
      `SELECT * FROM assistant_proposals WHERE user_id = ? AND token_id = ? ${status ? "AND status = ?" : ""} ORDER BY created_at DESC LIMIT ?`
    )
    .bind(...(status ? [userId, tokenId, status, limit] : [userId, tokenId, limit]))
    .all<ProposalRow>();
  return results ?? [];
}

function memoryKind(t: "constraint" | "event" | "preference" | "report") {
  return t === "preference" ? "preference" : t === "constraint" ? "constraint" : "note";
}

function contextText(c: { text: string; date?: string }) {
  return c.date ? `${c.text} (${c.date})` : c.text;
}
