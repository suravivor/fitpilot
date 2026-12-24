// Proposals: the ONLY way an assistant can cause a write. A proposal is stored as pending and reaches the
// diary only when the user lets it in. Allowed kinds: meal, water, weight, workout (+ edit_entry, context).
// Who lets it in (save_mode, migration 0018), never conflated:
// - user_approved: the user approved it inside FitPilot with a valid session;
// - chat_confirmed (2026-12-24, Raviv): the user confirmed the exact values in the chat with their assistant
//   (meal / workout, assistant sends confirmedInChat: true). NOT for uncertain photo estimates, and NOT when a
//   similar entry already exists that day/slot — those still wait for a decision in the app;
// - self_reported (2026-12-24): water / weight / waist are the user's own numbers (an unusual >3 kg jump or a
//   same-day duplicate still waits for the app);
// Every saved proposal can be undone from the app (undoProposal) and edited in the diary.
// One exception, decided by the user (2026-12-07): context whose every domain is
// fitness/nutrition/sleep/water is saved to coach memory directly (status auto_saved),
// marked as coming from the assistant. It never touches diary data, goals or plans.
import { applyEntry, changedFields, computeAfter, entryChangesSchema, EntryEditError, loadEntry, type EntrySnapshot } from "@/lib/entry-edit";
import { addMemory, memoryInsert, sameMemory, type MemoryMeta } from "@/lib/repo/coach";
import { autoSaveEligible, ContextDatesError, isContextInstant, isStructured, resolveWindow } from "./context-policy";
import { similarEntries } from "@/lib/food/duplicates";
import { defaultSlotFor, deleteMeal, getDiary, getMeal, type MealSlot } from "@/lib/repo/meals";
import { deleteWorkout } from "@/lib/repo/workouts";
import { z } from "zod";
import { newId } from "@/lib/ids";
import { canonicalJson, sha256Hex } from "./crypto";
import { PROPOSAL_TTL_HOURS } from "./config";
import { logItemSchema, resolveItems, UnresolvedItemError } from "@/lib/food/resolve";
import { totalsOf } from "@/lib/repo/meals";
import { addBodyMeasurement, listWeightEntries } from "@/lib/db";
import { getHabits } from "@/lib/repo/coach";
import { FutureDateError, logMeal, logWater, logWeight, logWorkout, workoutSetSchema, type Actor } from "@/lib/logging";
import { isValidDateStr, localMinutes, todayLocal } from "@/lib/time";
import { markAnsweredStatement, scaleItems, shareForAnswer } from "./photo-share";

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

const MEAL_SLOTS = ["breakfast", "lunch", "dinner", "snack"] as const;
const SLOT_ALIASES: Record<string, MealSlot> = {
  breakfast: "breakfast", "בוקר": "breakfast", "ארוחת בוקר": "breakfast",
  lunch: "lunch", "צהריים": "lunch", "צהרים": "lunch", "ארוחת צהריים": "lunch", "ארוחת צהרים": "lunch",
  dinner: "dinner", supper: "dinner", "ערב": "dinner", "ארוחת ערב": "dinner",
  snack: "snack", snacks: "snack", "נשנוש": "snack", "ביניים": "snack", "ארוחת ביניים": "snack", "חטיף": "snack",
};
/** "ארוחת צהריים", "Lunch", " dinner " → canonical slot; anything else is returned unchanged (and then rejected). */
export function normalizeSlot(v: unknown): unknown {
  if (typeof v !== "string") return v;
  return SLOT_ALIASES[v.trim().toLowerCase()] ?? SLOT_ALIASES[v.trim()] ?? v;
}
/**
 * The meal slot under any of the names assistants use (mealSlot / slot / meal_slot / mealType / meal_type /
 * meal) and in Hebrew or English. Before this, an unknown key was silently dropped and the meal was filed by
 * the APPROVAL time (evening → "ערב").
 */
function withCanonicalSlot(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const o = { ...(raw as Record<string, unknown>) };
  const v = o.mealSlot ?? o.slot ?? o.meal_slot ?? o.mealType ?? o.meal_type ?? o.meal;
  for (const k of ["slot", "meal_slot", "mealType", "meal_type", "meal"]) delete o[k];
  if (v !== undefined && v !== null && v !== "") o.mealSlot = normalizeSlot(v);
  else delete o.mealSlot;
  return o;
}

/** Set by the assistant ONLY after the user confirmed these exact values in the chat. */
const confirmedInChat = z.boolean().optional();

const proposalMealItem = logItemSchema.extend({
  origin: itemOrigin,
  quantitySource: z.enum(["reported", "estimated"]).optional().default("reported"),
  confidence: z.enum(["HIGH", "MEDIUM", "LOW"]).optional(),
});

export const proposalSchemas = {
  meal: z.preprocess(
    withCanonicalSlot,
    z
      .object({
        clientRequestId,
        date: localDate.optional(),
        mealSlot: z.enum(MEAL_SLOTS).optional(),
        name: z.string().trim().max(80).optional(),
        items: z.array(proposalMealItem).min(1).max(30),
        note: z.string().trim().max(200).optional(),
        confirmedInChat,
        // The answer to a meal photo the user sent to this assistant (get_photo_shares). Always pending.
        photoShareId: z.string().trim().min(3).max(64).optional(),
      })
      .superRefine((v, ctx) => {
        v.items.forEach((it, i) => {
          if (it.origin === "database" && !it.foodId) ctx.addIssue({ code: "custom", path: ["items", i, "foodId"], message: "database items need foodId (use search_foods)" });
          if (it.origin !== "database" && !it.manual) ctx.addIssue({ code: "custom", path: ["items", i, "manual"], message: "non-database items need manual values" });
        });
      })
  ),
  water: z.object({ clientRequestId, date: localDate.optional(), ml: z.number().int().min(50).max(3000), confirmedInChat }),
  // Weigh-in and/or waist (Life Coach weekly event). At least one of the two (checked in preview).
  weight: z.object({ clientRequestId, date: localDate.optional(), kg: z.number().min(25).max(350).optional(), waistCm: z.number().min(40).max(250).optional(), confirmedInChat }),
  workout: z.object({
    clientRequestId,
    confirmedInChat,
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
  save_mode?: SaveMode | null;
  undone_at?: string | null;
  result_detail?: string | null;
  error: string | null;
  push_status: string | null;
  expires_at: string;
  decided_at: string | null;
  created_at: string;
}

const r1 = (n: number) => Math.round(n);

export type SaveMode = "user_approved" | "chat_confirmed" | "self_reported" | "auto_policy";

export class ProposalValidationError extends Error {
  constructor(public code: "UNMATCHED_ITEMS" | "FUTURE_DATE" | "EMPTY" | "ENTRY_NOT_FOUND" | "INCONSISTENT_MACROS" | "NO_CHANGES" | "CONFLICT" | "NOT_FOUND" | "INVALID_DATES", public details: Record<string, unknown>) {
    super(code);
  }
}

export interface MealDuplicate {
  type: "meal" | "pending_proposal";
  name: string;
  slot: string | null;
  time: string | null;
  mealId: string | null;
  calories: number | null;
  proposalId?: string;
}

/**
 * Same rule as the in-app diary warning (lib/food/duplicates.ts), against what is ALREADY in the diary that
 * day+slot AND other proposals still waiting for a decision (two versions of one dish proposed one after the
 * other used to be approved and counted together).
 */
export async function mealDuplicates(
  db: D1Database,
  userId: string,
  date: string,
  slot: string,
  items: Array<{ foodId?: string | null; name: string }>,
  name: string | null,
  excludeProposalId?: string
): Promise<MealDuplicate[]> {
  const fromDiary = similarEntries(items.map((it) => ({ foodId: it.foodId ?? null, name: it.name })), await getDiary(db, userId, date), slot, name).map(
    (x): MealDuplicate => ({ type: "meal", name: x.name, slot: x.slot, time: x.time, mealId: x.mealId, calories: x.calories })
  );
  const { results } = await db
    .prepare(`SELECT id, preview FROM assistant_proposals WHERE user_id = ? AND kind = 'meal' AND status = 'pending' AND expires_at > ? AND id != ?`)
    .bind(userId, new Date().toISOString(), excludeProposalId ?? "")
    .all<{ id: string; preview: string }>();
  const pending: MealDuplicate[] = [];
  for (const r of results ?? []) {
    const pv = JSON.parse(r.preview) as { date?: string; mealSlot?: string | null; name?: string | null; items?: Array<{ name: string; calories?: number }>; totals?: { calories?: number } };
    if (pv.date !== date || (pv.mealSlot && pv.mealSlot !== slot)) continue;
    const asDiary = [{ name: pv.name ?? null, meal_slot: pv.mealSlot ?? null, items: (pv.items ?? []).map((i) => ({ food_item_id: null, food_name: i.name, quantity: 0, calories_kcal: i.calories })) }];
    const hit = similarEntries(items.map((it) => ({ foodId: null, name: it.name })), asDiary, slot, name)[0];
    if (hit) pending.push({ type: "pending_proposal", name: pv.name ?? hit.name, slot: pv.mealSlot ?? null, time: null, mealId: null, calories: pv.totals?.calories ?? null, proposalId: r.id });
  }
  return [...fromDiary, ...pending].slice(0, 6);
}

/**
 * Chat confirmation / self-report policy (2026-12-24). Returns how the proposal may be saved WITHOUT a tap in
 * the app, or null when the user must decide in the app. Kept deliberately narrow; every saved entry can be undone.
 */
export function autoSaveMode(kind: ProposalKind, input: Record<string, unknown>, preview: Record<string, unknown>, duplicates: unknown[]): Exclude<SaveMode, "user_approved" | "auto_policy"> | null {
  if (duplicates.length > 0) return null; // a similar entry exists: replace / merge / add — the user decides
  if (input.photoShareId) return null; // the answer to a shared photo always comes back as a proposal
  if (kind === "water") return "self_reported";
  if (kind === "weight") return preview.unusualChange ? null : "self_reported";
  if (kind === "meal" || kind === "workout") {
    if (input.confirmedInChat !== true) return null;
    if (kind === "meal") {
      const items = (input.items as Array<{ origin?: string; confidence?: string }>) ?? [];
      // An uncertain photo estimate still needs a look in the app (the one remaining in-app approval).
      if (items.some((i) => i.origin === "photo_estimate" && i.confidence !== "HIGH")) return null;
    }
    return "chat_confirmed";
  }
  return null; // edit_entry and context keep their own rules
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
    // The slot is fixed NOW, from the proposal itself: the assistant's slot, else the time the meal was reported
    // (in the user's timezone) — never the time someone later taps "approve".
    const mealSlot: MealSlot = m.mealSlot ?? defaultSlotFor(localMinutes(now, a.tz));
    const similar = await mealDuplicates(db, a.userId, date, mealSlot, m.items, m.name ?? null);
    return {
      preview: {
        date,
        mealSlot,
        mealSlotInferred: !m.mealSlot,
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
      duplicates: similar,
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

  // A photo the user shared with this assistant: file it on that photo's day and meal, count only the eaten portion.
  let share: Awaited<ReturnType<typeof shareForAnswer>> = null;
  if (kind === "meal" && (input as { photoShareId?: string }).photoShareId) {
    share = await shareForAnswer(db, a.userId, tokenId, (input as unknown as { photoShareId: string }).photoShareId, now);
    if (!share) throw new ProposalValidationError("NOT_FOUND", { message: "photoShareId is unknown, expired, already answered, or not shared with you" });
    const m = input as unknown as ProposalInput<"meal">;
    input = { ...m, date: share.local_date, mealSlot: (share.meal_slot as MealSlot | null) ?? m.mealSlot, items: scaleItems(m.items, share.portion) } as typeof input;
  }

  const built = await buildPreview(db, a, kind, input, now);
  const preview = share ? { ...(built.preview as Record<string, unknown>), photoShare: { serving: share.serving, portion: share.portion } } : built.preview;
  const duplicates = built.duplicates;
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
    const insert = db
      .prepare(
        `INSERT INTO assistant_proposals (id, user_id, token_id, kind, payload, payload_hash, preview, duplicates, client_request_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, a.userId, tokenId, kind, JSON.stringify(input), hash, JSON.stringify(preview), JSON.stringify(duplicates), input.clientRequestId, expires, now.toISOString());
    // The proposal and "answered" (image bytes dropped) land together, or not at all.
    if (share) await db.batch([insert, markAnsweredStatement(db, share.id, id)]);
    else await insert.run();
    }
  } catch (e) {
    // Two concurrent identical requests: the UNIQUE (token_id, client_request_id) decides.
    const again = await db.prepare(`SELECT * FROM assistant_proposals WHERE token_id = ? AND client_request_id = ?`).bind(tokenId, input.clientRequestId).first<ProposalRow>();
    if (again) return again.payload_hash === hash ? { kind: "existing", row: again } : { kind: "conflict" };
    throw e;
  }
  // Chat confirmation / self-report: saved now through exactly the same approval path as an in-app tap
  // (atomic claim, same write functions, same duplicate re-check), recorded with its own save_mode.
  const mode = autoSaveMode(kind, input as Record<string, unknown>, preview as Record<string, unknown>, duplicates as unknown[]);
  if (mode) await decideProposal(db, a, id, "approve", now, { saveMode: mode });
  const row = (await db.prepare(`SELECT * FROM assistant_proposals WHERE id = ?`).bind(id).first<ProposalRow>())!;
  return { kind: "created", row };
}

/** Public shape for assistants and the UI (no internal user/token ids). */
export function publicProposal(p: ProposalRow, now = new Date()) {
  const status = p.undone_at ? "undone" : p.status === "pending" && new Date(p.expires_at).getTime() <= now.getTime() ? "expired" : p.status;
  const saved = !p.undone_at && (p.status === "approved" || p.status === "auto_saved");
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
    saved,
    // Who let it in: the user in the app, the user in the chat, the user's own report, or FitPilot's domain
    // policy (context). Never conflated. Rows from before 0018 are derived from the status as before.
    saveMode: p.save_mode ?? (p.status === "auto_saved" ? "auto_policy" : p.status === "approved" ? "user_approved" : null),
    undoneAt: p.undone_at ?? null,
    canUndo: saved && UNDOABLE.includes(p.kind) && p.status !== "approving",
    entityId: saved ? p.result_entity_id : null,
    error: p.status === "failed" ? p.error : null,
  };
}

export type DecideOutcome =
  | { ok: true; status: "approved" | "auto_saved"; entityId: string | null }
  | { ok: true; status: "rejected" }
  | { ok: false; code: "DUPLICATE"; duplicates: MealDuplicate[] }
  | { ok: false; code: "NOT_FOUND" | "EXPIRED" | "ALREADY_DECIDED" | "INVALID" | "FAILED" | "CONFLICT" | "BAD_TARGET"; detail?: string };

export interface DecideOptions {
  /** Internal only (createProposal): saved by chat confirmation / self-report instead of an in-app tap. */
  saveMode?: "chat_confirmed" | "self_reported";
  /** The user may set or correct the meal slot on the approval screen (the user is the authority). */
  mealSlot?: MealSlot;
  /** When a similar meal exists that day+slot: add anyway, replace that meal, or merge into it. */
  resolution?: "add" | "replace" | "merge";
  targetMealId?: string;
}

const UNDOABLE: ProposalKind[] = ["meal", "water", "weight", "workout"];

/**
 * Approve or reject — called ONLY from the user's authenticated session.
 * The status flip pending→approving is a single conditional UPDATE, so two
 * concurrent approvals cannot both execute. The stored payload is used as-is
 * (the approval request cannot modify it) and is re-validated before writing.
 */
export async function decideProposal(db: D1Database, a: Actor, proposalId: string, decision: "approve" | "reject", now = new Date(), opts: DecideOptions = {}): Promise<DecideOutcome> {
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
  const back = () => db.prepare(`UPDATE assistant_proposals SET status = 'pending', decided_at = NULL WHERE id = ? AND status = 'approving'`).bind(p.id).run();
  // Meals: the duplicate check runs AGAIN now, against the diary as it is at this moment — the second of two
  // versions of a dish is caught even when both were proposed before either was approved.
  if (p.kind === "meal") {
    const pv = JSON.parse(p.preview) as { date: string; mealSlot: string | null; name: string | null };
    const m = proposalSchemas.meal.parse(JSON.parse(p.payload));
    const slot = opts.mealSlot ?? pv.mealSlot ?? m.mealSlot ?? "snack";
    const dups = (await mealDuplicates(db, a.userId, pv.date, slot, m.items, m.name ?? null, p.id)).filter((d) => d.type === "meal");
    if (dups.length && !opts.resolution) {
      await back();
      return { ok: false, code: "DUPLICATE", duplicates: dups };
    }
    if ((opts.resolution === "replace" || opts.resolution === "merge") && !dups.some((d) => d.mealId && d.mealId === opts.targetMealId)) {
      await back();
      return { ok: false, code: "BAD_TARGET" };
    }
  }
  try {
    const { entityId, detail } = await execute(db, a, p, opts);
    const status = opts.saveMode ? "auto_saved" : "approved";
    await db
      .prepare(`UPDATE assistant_proposals SET status = ?, save_mode = ?, result_entity_id = ?, result_detail = ? WHERE id = ? AND status = 'approving'`)
      .bind(status, opts.saveMode ?? "user_approved", entityId, detail ? JSON.stringify(detail) : null, p.id)
      .run();
    return { ok: true, status, entityId };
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

type ExecResult = { entityId: string | null; detail?: Record<string, unknown> };

/**
 * Writes through the same functions the app's own screens use. The DATE (and a meal's SLOT) always come from
 * the stored preview — fixed when the proposal was made and shown to the user — never from the moment of approval:
 * yesterday's dinner approved this morning stays yesterday's dinner.
 */
async function execute(db: D1Database, a: Actor, p: ProposalRow, opts: DecideOptions = {}): Promise<ExecResult> {
  const out = await executeInner(db, a, p, opts);
  return typeof out === "object" && out !== null ? out : { entityId: out };
}

async function executeInner(db: D1Database, a: Actor, p: ProposalRow, opts: DecideOptions): Promise<string | null | ExecResult> {
  const raw = JSON.parse(p.payload);
  const pv = JSON.parse(p.preview) as { date?: string; mealSlot?: MealSlot | null };
  const date = pv.date && isValidDateStr(pv.date) ? pv.date : undefined;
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
    const slot: MealSlot = opts.mealSlot ?? pv.mealSlot ?? m.mealSlot ?? defaultSlotFor(localMinutes(new Date(p.created_at), a.tz));
    const { meal } = await logMeal(
      db,
      a,
      {
        clientRequestId: `cx_${p.id}`.slice(0, 64),
        date: date ?? m.date,
        mealSlot: slot,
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
    if (opts.resolution === "merge" && opts.targetMealId && opts.targetMealId !== meal.id) {
      // One meal: move the new items into the existing meal, drop the empty new row.
      const target = await getMeal(db, a.userId, opts.targetMealId);
      if (!target) throw new ProposalValidationError("NOT_FOUND", {});
      const itemIds = meal.items.map((i) => i.id);
      await db.batch([
        db.prepare(`UPDATE meal_items SET meal_id = ? WHERE meal_id = ?`).bind(target.id, meal.id),
        db.prepare(`DELETE FROM meals WHERE id = ? AND user_id = ?`).bind(meal.id, a.userId),
      ]);
      return { entityId: target.id, detail: { merge: { mealId: target.id, itemIds } } };
    }
    if (opts.resolution === "replace" && opts.targetMealId && opts.targetMealId !== meal.id) {
      const old = await getMeal(db, a.userId, opts.targetMealId);
      if (old) await deleteMeal(db, a.userId, old.id);
      return { entityId: meal.id, detail: { replaced: old ? { mealId: old.id, name: old.name ?? old.items.map((i) => i.food_name).join(", ") } : null } };
    }
    return meal.id;
  }
  if (p.kind === "water") {
    const w = proposalSchemas.water.parse(raw);
    await logWater(db, a, { date: date ?? w.date, addWaterMl: w.ml });
    return { entityId: null, detail: { water: { date: date ?? w.date ?? todayLocal(a.tz), ml: w.ml } } };
  }
  if (p.kind === "weight") {
    const w = proposalSchemas.weight.parse(raw);
    const day = date ?? w.date ?? todayLocal(a.tz);
    let id: string | null = null;
    let weightId: string | null = null;
    let waistId: string | null = null;
    if (w.kg != null) id = weightId = (await logWeight(db, a, { valueKg: w.kg, measuredAt: day, note: "via assistant" })).entry.id;
    if (w.waistCm != null) {
      const m = await addBodyMeasurement(db, a.userId, "waist", w.waistCm, day);
      waistId = m.id;
      id ??= m.id;
    }
    return { entityId: id, detail: { weightId, waistId } };
  }
  const w = proposalSchemas.workout.parse(raw);
  const wDate = date ?? w.date;
  const startedAt = wDate && wDate !== todayLocal(a.tz) ? `${wDate}T12:00:00.000Z` : undefined;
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

export type UndoOutcome = { ok: true; kind: ProposalKind; note?: "replaced_not_restored" } | { ok: false; code: "NOT_FOUND" | "NOT_UNDOABLE" | "ALREADY_UNDONE" };

/**
 * "Undo" after a save (chat-confirmed, self-reported or approved in the app): removes exactly what that approval
 * wrote. One atomic claim (undone_at IS NULL) so a double tap cannot subtract water twice. Only the owner, from
 * the app. A meal that REPLACED another is removed, but the replaced meal is not brought back (said in the UI).
 */
export async function undoProposal(db: D1Database, a: Actor, proposalId: string, now = new Date()): Promise<UndoOutcome> {
  const p = await db.prepare(`SELECT * FROM assistant_proposals WHERE id = ? AND user_id = ?`).bind(proposalId, a.userId).first<ProposalRow>();
  if (!p) return { ok: false, code: "NOT_FOUND" };
  if (p.undone_at) return { ok: false, code: "ALREADY_UNDONE" };
  if (!(p.status === "approved" || p.status === "auto_saved") || !UNDOABLE.includes(p.kind)) return { ok: false, code: "NOT_UNDOABLE" };
  const claim = await db
    .prepare(`UPDATE assistant_proposals SET undone_at = ? WHERE id = ? AND user_id = ? AND undone_at IS NULL AND status IN ('approved','auto_saved')`)
    .bind(now.toISOString(), p.id, a.userId)
    .run();
  if (claim.meta.changes !== 1) return { ok: false, code: "ALREADY_UNDONE" };
  const detail = (p.result_detail ? JSON.parse(p.result_detail) : {}) as {
    merge?: { mealId: string; itemIds: string[] };
    replaced?: { mealId: string } | null;
    water?: { date: string; ml: number };
    weightId?: string | null;
    waistId?: string | null;
  };
  if (p.kind === "meal") {
    if (detail.merge) {
      const ids = detail.merge.itemIds;
      if (ids.length)
        await db
          .prepare(`DELETE FROM meal_items WHERE id IN (${ids.map(() => "?").join(",")}) AND meal_id IN (SELECT id FROM meals WHERE user_id = ?)`)
          .bind(...ids, a.userId)
          .run();
    } else if (p.result_entity_id) await deleteMeal(db, a.userId, p.result_entity_id);
    return detail.replaced ? { ok: true, kind: "meal", note: "replaced_not_restored" } : { ok: true, kind: "meal" };
  }
  if (p.kind === "water") {
    const raw = proposalSchemas.water.parse(JSON.parse(p.payload));
    const pv = JSON.parse(p.preview) as { date?: string };
    await logWater(db, a, { date: detail.water?.date ?? pv.date, addWaterMl: -(detail.water?.ml ?? raw.ml) });
    return { ok: true, kind: "water" };
  }
  if (p.kind === "weight") {
    const weightId = detail.weightId ?? (p.result_detail ? null : p.result_entity_id);
    const stmts = [];
    if (weightId) stmts.push(db.prepare(`DELETE FROM weight_entries WHERE id = ? AND user_id = ?`).bind(weightId, a.userId));
    if (detail.waistId) stmts.push(db.prepare(`DELETE FROM body_measurements WHERE id = ? AND user_id = ?`).bind(detail.waistId, a.userId));
    if (stmts.length) await db.batch(stmts);
    return { ok: true, kind: "weight" };
  }
  if (p.result_entity_id) await deleteWorkout(db, a.userId, p.result_entity_id);
  return { ok: true, kind: "workout" };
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
