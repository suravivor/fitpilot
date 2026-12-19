import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { buildSnapshot } from "@/lib/coach/snapshot";
import { analyzeWeek } from "@/lib/coach/adaptive";
import { addMemory, addMessage, setCommitment } from "@/lib/repo/coach";
import { getLatestInsight, listWeightEntries, saveCheckIn, saveInsight, type SetNutritionTargetsAction } from "@/lib/db";
import { loadLifeCoach } from "@/lib/coach/engine";
import { weekStart } from "@/lib/time";
import type { Viewer } from "@/lib/viewer";

export const runtime = "edge";

async function load(viewer: Viewer) {
  const db = getDb();
  const s = await buildSnapshot(db, { userId: viewer.userId, locale: viewer.locale, tz: viewer.tz, name: viewer.displayName, profile: viewer.profile });
  return { db, s, analysis: analyzeWeek(s) };
}

/** Read-only: this week's analysis and the pending proposal (if any). */
export const GET = withViewer(async ({ viewer }) => {
  const { db, s, analysis } = await load(viewer);
  const pending = await getLatestInsight(db, viewer.userId, "weekly_checkin");
  const existing = await db
    .prepare(`SELECT * FROM check_ins WHERE user_id = ? AND week_start_date = ? ORDER BY created_at DESC LIMIT 1`)
    .bind(viewer.userId, weekStart(s.today))
    .first();
  // Life Coach: what to ask for now, plus the previous readings for comparison.
  const [lifeCoach, weights, waist] = await Promise.all([
    loadLifeCoach(db, s),
    listWeightEntries(db, viewer.userId, 2),
    db
      .prepare(`SELECT value_cm, substr(measured_at, 1, 10) AS date FROM body_measurements WHERE user_id = ? AND measurement_type = 'waist' ORDER BY measured_at DESC, created_at DESC LIMIT 2`)
      .bind(viewer.userId)
      .all<{ value_cm: number; date: string }>(),
  ]);
  const w = weights.map((e) => ({ value: e.value_kg, date: e.measured_at.slice(0, 10) }));
  const c = (waist.results ?? []).map((r) => ({ value: r.value_cm, date: r.date }));
  return json({
    analysis,
    // Done = a check-in exists in the current weekly cycle (the user's own day), else this calendar week.
    checkin: lifeCoach ? (lifeCoach.weekly.done ? existing ?? { doneThisCycle: true } : null) : existing ?? null,
    lifeCoach,
    measurements: { weight: { last: w[0] ?? null, previous: w[1] ?? null }, waist: { last: c[0] ?? null, previous: c[1] ?? null } },
    pending: pending && pending.approval_state === "PENDING" ? { id: pending.id, body: pending.body, action: pending.action_json ? JSON.parse(pending.action_json) : null } : null,
  });
});

const schema = z.object({
  energy: z.number().int().min(1).max(5).nullable().optional(),
  sleep: z.number().int().min(1).max(5).nullable().optional(),
  stress: z.number().int().min(1).max(5).nullable().optional(),
  hunger: z.number().int().min(1).max(5).nullable().optional(),
  readiness: z.number().int().min(1).max(5).nullable().optional(),
  adherence: z.number().int().min(0).max(100).nullable().optional(),
  note: z.string().max(600).nullable().optional(),
  workoutsNextWeek: z.number().int().min(0).max(7).nullable().optional(),
});

/** Save the check-in answers; create an approval-gated proposal when the data supports one. */
export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const { db, s, analysis } = await load(viewer);
  const wk = weekStart(s.today);
  await saveCheckIn(db, viewer.userId, wk, {
    energyLevel: b.energy ?? null,
    sleepQuality: b.sleep ?? null,
    stressLevel: b.stress ?? null,
    hungerLevel: b.hunger ?? null,
    trainingCompletionPct: s.trainingDaysPerWeek ? Math.round((s.workoutsThisWeek / s.trainingDaysPerWeek) * 100) : null,
    nutritionAdherencePct: b.adherence ?? null,
    freeTextFeedback: b.note ?? null,
    readinessLevel: b.readiness ?? null,
  });
  if (b.workoutsNextWeek != null) {
    await setCommitment(db, viewer.userId, "workouts_per_week", b.workoutsNextWeek || null);
    if (b.workoutsNextWeek > 0)
      await addMemory(db, viewer.userId, "decision", viewer.locale === "he" ? `התחייבות: ${b.workoutsNextWeek} אימונים בשבוע (נקבע בבדיקה השבועית ${wk})` : `Commitment: ${b.workoutsNextWeek} workouts/week (set in check-in ${wk})`, "checkin");
  }

  let proposalId: string | null = null;
  const pending = await getLatestInsight(db, viewer.userId, "weekly_checkin");
  // High hunger/low energy reported → don't push a further cut this week.
  const strained = (b.hunger ?? 0) >= 5 || (b.energy ?? 5) <= 1;
  const cut = analysis.proposal && analysis.current && analysis.proposal.calories < analysis.current.calories;
  if (analysis.proposal && !(strained && cut) && !(pending && pending.approval_state === "PENDING")) {
    const action: SetNutritionTargetsAction = {
      type: "set_nutrition_targets",
      calories_kcal: analysis.proposal.calories,
      protein_g: analysis.proposal.protein,
      carbs_g: analysis.proposal.carbs,
      fat_g: analysis.proposal.fat,
    };
    const ins = await saveInsight(
      db,
      viewer.userId,
      {
        insight_type: "weekly_checkin",
        title: viewer.locale === "he" ? "הצעה מהבדיקה השבועית" : "Weekly check-in proposal",
        body: [analysis.reason, analysis.expected].filter(Boolean).join(" "),
        data_used: { analysis, answers: b },
        confidence: analysis.quality === "good" ? "MEDIUM" : "LOW",
        requires_approval: true,
      },
      // saveInsight's signature predates the union; the approval gate validates the shape.
      action as unknown as Parameters<typeof saveInsight>[3]
    );
    proposalId = ins.id;
  }

  await addMessage(db, viewer.userId, {
    role: "coach",
    kind: "weekly",
    // One summary per weekly cycle (the user's own check-in day).
    dedupeKey: `checkin-summary:${(await loadLifeCoach(db, s))?.weekly.eventDate ?? wk}`,
    body: [
      viewer.locale === "he" ? "סיכום הבדיקה השבועית" : "Weekly check-in summary",
      ...analysis.summary,
      strained && cut
        ? viewer.locale === "he"
          ? "דיווחת על רעב גבוה או אנרגיה נמוכה, אז השבוע לא אציע להוריד קלוריות. נבדוק שוב בשבוע הבא."
          : "You reported high hunger or low energy, so I won't suggest a cut this week."
        : analysis.reason,
    ].join("\n"),
    data: { proposalId },
  });

  return json({ ok: true, analysis, proposalId });
});
