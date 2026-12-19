// Training data access: plans, sessions, history, personal records.
import { newId } from "../ids";
import { localDate } from "../time";
import { templateByKey } from "../training/templates";
import { bestE1rm, bestWeight, volume, type SetLike } from "../training/progression";

export interface PlanExercise {
  id: string;
  plan_day_id: string;
  exercise_id: string | null;
  exercise_name: string;
  position: number;
  target_sets: number;
  rep_min: number;
  rep_max: number;
  rest_seconds: number;
  superset_group: string | null;
  equipment?: string | null;
  muscle_groups?: string | null;
}

export interface PlanDay {
  id: string;
  plan_id: string;
  day_index: number;
  name: string;
  exercises: PlanExercise[];
}

export interface Plan {
  id: string;
  name: string;
  description: string | null;
  days_per_week: number | null;
  is_active: number;
  template_key: string | null;
  days: PlanDay[];
}

export async function listPlans(db: D1Database, userId: string): Promise<Plan[]> {
  const { results: plans } = await db
    .prepare(`SELECT id, name, description, days_per_week, is_active, template_key FROM workout_plans WHERE user_id = ? ORDER BY is_active DESC, created_at DESC`)
    .bind(userId)
    .all<Omit<Plan, "days">>();
  if (!plans?.length) return [];
  const { results: days } = await db
    .prepare(`SELECT id, plan_id, day_index, name FROM workout_plan_days WHERE user_id = ? ORDER BY day_index ASC`)
    .bind(userId)
    .all<Omit<PlanDay, "exercises">>();
  const { results: exs } = await db
    .prepare(
      `SELECT pe.*, e.equipment, e.muscle_groups FROM workout_plan_exercises pe
         JOIN workout_plan_days d ON d.id = pe.plan_day_id
         LEFT JOIN exercises e ON e.id = pe.exercise_id
        WHERE d.user_id = ? ORDER BY pe.position ASC`
    )
    .bind(userId)
    .all<PlanExercise>();
  return plans.map((p) => ({
    ...p,
    days: (days ?? [])
      .filter((d) => d.plan_id === p.id)
      .map((d) => ({ ...d, exercises: (exs ?? []).filter((e) => e.plan_day_id === d.id) })),
  }));
}

export async function getActivePlan(db: D1Database, userId: string): Promise<Plan | null> {
  const plans = await listPlans(db, userId);
  return plans.find((p) => p.is_active === 1) ?? null;
}

export async function createPlanFromTemplate(db: D1Database, userId: string, key: string, locale: "he" | "en") {
  const tpl = templateByKey(key);
  if (!tpl) return null;
  const { results: known } = await db.prepare(`SELECT id, name FROM exercises WHERE user_id IS NULL`).all<{ id: string; name: string }>();
  const names = new Map((known ?? []).map((e) => [e.id, e.name]));
  const planId = newId("plan");
  const stmts: D1PreparedStatement[] = [
    db.prepare(`UPDATE workout_plans SET is_active = 0 WHERE user_id = ?`).bind(userId),
    db
      .prepare(
        `INSERT INTO workout_plans (id, user_id, name, description, days_per_week, is_active, source, template_key) VALUES (?, ?, ?, ?, ?, 1, 'USER', ?)`
      )
      .bind(planId, userId, tpl.name[locale], tpl.description[locale], tpl.daysPerWeek, tpl.key),
  ];
  tpl.days.forEach((d, di) => {
    const dayId = newId("pday");
    stmts.push(
      db.prepare(`INSERT INTO workout_plan_days (id, plan_id, user_id, day_index, name) VALUES (?, ?, ?, ?, ?)`).bind(dayId, planId, userId, di, d.name[locale])
    );
    d.exercises.forEach((e, ei) => {
      if (!names.has(e.exerciseId)) return; // library row missing → skip rather than insert a dangling reference
      stmts.push(
        db
          .prepare(
            `INSERT INTO workout_plan_exercises (id, plan_day_id, exercise_id, exercise_name, position, target_sets, rep_min, rep_max, rest_seconds)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(newId("pex"), dayId, e.exerciseId, names.get(e.exerciseId)!, ei, e.sets, e.repMin, e.repMax, e.rest)
      );
    });
  });
  await db.batch(stmts);
  return planId;
}

export async function setActivePlan(db: D1Database, userId: string, planId: string): Promise<boolean> {
  const own = await db.prepare(`SELECT id FROM workout_plans WHERE id = ? AND user_id = ?`).bind(planId, userId).first();
  if (!own) return false;
  await db.batch([
    db.prepare(`UPDATE workout_plans SET is_active = 0 WHERE user_id = ?`).bind(userId),
    db.prepare(`UPDATE workout_plans SET is_active = 1 WHERE id = ? AND user_id = ?`).bind(planId, userId),
  ]);
  return true;
}

export async function deletePlan(db: D1Database, userId: string, planId: string): Promise<boolean> {
  const res = await db.prepare(`DELETE FROM workout_plans WHERE id = ? AND user_id = ?`).bind(planId, userId).run();
  return (res.meta?.changes ?? 0) > 0;
}

/** Replace one plan day's exercises (edit plan). */
export async function updatePlanDay(
  db: D1Database,
  userId: string,
  dayId: string,
  name: string | undefined,
  exercises: Array<{ exerciseId: string | null; exerciseName: string; sets: number; repMin: number; repMax: number; rest: number }>
): Promise<boolean> {
  const own = await db.prepare(`SELECT id FROM workout_plan_days WHERE id = ? AND user_id = ?`).bind(dayId, userId).first();
  if (!own) return false;
  const stmts: D1PreparedStatement[] = [];
  if (name) stmts.push(db.prepare(`UPDATE workout_plan_days SET name = ? WHERE id = ?`).bind(name, dayId));
  stmts.push(db.prepare(`DELETE FROM workout_plan_exercises WHERE plan_day_id = ?`).bind(dayId));
  exercises.forEach((e, i) =>
    stmts.push(
      db
        .prepare(
          `INSERT INTO workout_plan_exercises (id, plan_day_id, exercise_id, exercise_name, position, target_sets, rep_min, rep_max, rest_seconds)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(newId("pex"), dayId, e.exerciseId, e.exerciseName, i, e.sets, e.repMin, e.repMax, e.rest)
    )
  );
  await db.batch(stmts);
  return true;
}

/** The plan day that comes after the last one the user trained. */
export async function nextPlanDay(db: D1Database, userId: string, plan: Plan | null): Promise<PlanDay | null> {
  if (!plan || plan.days.length === 0) return null;
  const last = await db
    .prepare(`SELECT plan_day_id FROM workouts WHERE user_id = ? AND plan_day_id IS NOT NULL AND status = 'COMPLETED' ORDER BY started_at DESC LIMIT 1`)
    .bind(userId)
    .first<{ plan_day_id: string }>();
  const idx = last ? plan.days.findIndex((d) => d.id === last.plan_day_id) : -1;
  return plan.days[(idx + 1) % plan.days.length];
}

// ── Sessions ─────────────────────────────────────────────────────────────

export interface SessionSet {
  exerciseId?: string | null;
  exerciseName: string;
  exerciseOrder: number;
  setNumber: number;
  setType: "normal" | "warmup" | "drop" | "failure";
  reps: number | null;
  weightKg: number | null;
  rir?: number | null;
  rpe?: number | null;
  supersetGroup?: string | null;
}

export async function saveWorkout(
  db: D1Database,
  userId: string,
  tz: string,
  w: {
    clientRequestId: string;
    name: string | null;
    planDayId?: string | null;
    startedAt: string;
    durationMinutes?: number | null;
    feeling?: number | null;
    notes?: string | null;
    sets: SessionSet[];
  }
): Promise<{ id: string; duplicate: boolean }> {
  const existing = await db
    .prepare(`SELECT id FROM workouts WHERE user_id = ? AND client_request_id = ?`)
    .bind(userId, w.clientRequestId)
    .first<{ id: string }>();
  if (existing) return { id: existing.id, duplicate: true };

  // Plan day must belong to the user, otherwise ignore it.
  let planDayId: string | null = null;
  let planId: string | null = null;
  if (w.planDayId) {
    const d = await db.prepare(`SELECT id, plan_id FROM workout_plan_days WHERE id = ? AND user_id = ?`).bind(w.planDayId, userId).first<{ id: string; plan_id: string }>();
    if (d) {
      planDayId = d.id;
      planId = d.plan_id;
    }
  }

  const id = newId("wo");
  const started = new Date(w.startedAt);
  const startedIso = Number.isNaN(started.getTime()) ? new Date().toISOString() : started.toISOString();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO workouts (id, user_id, plan_id, plan_day_id, name, started_at, completed_at, duration_minutes, notes, status, client_request_id, local_date, feeling)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?)`
        )
        .bind(
          id,
          userId,
          planId,
          planDayId,
          w.name,
          startedIso,
          new Date().toISOString(),
          w.durationMinutes ?? null,
          w.notes ?? null,
          w.clientRequestId,
          localDate(new Date(startedIso), tz),
          w.feeling ?? null
        ),
      ...w.sets.map((s) =>
        db
          .prepare(
            `INSERT INTO workout_sets (id, workout_id, exercise_id, exercise_name, set_number, reps, weight_kg, rir, rpe, set_type, superset_group, exercise_order)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            newId("ws"),
            id,
            s.exerciseId ?? null,
            s.exerciseName,
            s.setNumber,
            s.reps,
            s.weightKg,
            s.rir ?? null,
            s.rpe ?? null,
            s.setType,
            s.supersetGroup ?? null,
            s.exerciseOrder
          )
      ),
    ]);
  } catch (e) {
    const again = await db.prepare(`SELECT id FROM workouts WHERE user_id = ? AND client_request_id = ?`).bind(userId, w.clientRequestId).first<{ id: string }>();
    if (again) return { id: again.id, duplicate: true };
    throw e;
  }
  return { id, duplicate: false };
}

export interface WorkoutRow {
  id: string;
  name: string | null;
  started_at: string;
  local_date: string | null;
  duration_minutes: number | null;
  feeling: number | null;
  plan_day_id: string | null;
}

export interface WorkoutSetRow extends SetLike {
  id: string;
  workout_id: string;
  exercise_id: string | null;
  exercise_name: string;
  set_number: number;
  exercise_order: number | null;
  superset_group: string | null;
}

export async function listWorkouts(db: D1Database, userId: string, limit = 20) {
  const { results: workouts } = await db
    .prepare(`SELECT id, name, started_at, local_date, duration_minutes, feeling, plan_day_id FROM workouts WHERE user_id = ? AND status = 'COMPLETED' ORDER BY started_at DESC LIMIT ?`)
    .bind(userId, limit)
    .all<WorkoutRow>();
  if (!workouts?.length) return [];
  const ids = workouts.map((w) => w.id);
  const { results: sets } = await db
    .prepare(`SELECT * FROM workout_sets WHERE workout_id IN (${ids.map(() => "?").join(",")}) ORDER BY exercise_order ASC, set_number ASC`)
    .bind(...ids)
    .all<WorkoutSetRow>();
  return workouts.map((w) => {
    const s = (sets ?? []).filter((x) => x.workout_id === w.id);
    return { ...w, sets: s, volume: volume(s), exercises: [...new Set(s.map((x) => x.exercise_name))] };
  });
}

export async function getWorkout(db: D1Database, userId: string, id: string) {
  const w = await db
    .prepare(`SELECT id, name, started_at, local_date, duration_minutes, feeling, plan_day_id, notes FROM workouts WHERE id = ? AND user_id = ?`)
    .bind(id, userId)
    .first<WorkoutRow & { notes: string | null }>();
  if (!w) return null;
  const { results } = await db
    .prepare(`SELECT * FROM workout_sets WHERE workout_id = ? ORDER BY exercise_order ASC, set_number ASC`)
    .bind(id)
    .all<WorkoutSetRow>();
  return { ...w, sets: results ?? [] };
}

export async function deleteWorkout(db: D1Database, userId: string, id: string): Promise<boolean> {
  const res = await db.prepare(`DELETE FROM workouts WHERE id = ? AND user_id = ?`).bind(id, userId).run();
  return (res.meta?.changes ?? 0) > 0;
}

/**
 * For each exercise: the sets from its last session and the session
 * before (for trend), excluding `excludeWorkoutId`.
 */
export async function lastSessionsFor(
  db: D1Database,
  userId: string,
  exerciseNames: string[],
  excludeWorkoutId?: string
): Promise<Map<string, { last: WorkoutSetRow[]; prev: WorkoutSetRow[]; lastDate: string | null }>> {
  const names = [...new Set(exerciseNames)].slice(0, 40);
  const out = new Map<string, { last: WorkoutSetRow[]; prev: WorkoutSetRow[]; lastDate: string | null }>();
  if (!names.length) return out;
  const { results } = await db
    .prepare(
      `SELECT ws.*, w.started_at, w.local_date FROM workout_sets ws JOIN workouts w ON w.id = ws.workout_id
        WHERE w.user_id = ? AND w.status = 'COMPLETED' AND ws.exercise_name IN (${names.map(() => "?").join(",")})
          AND w.id != ?
          AND w.started_at >= datetime('now', '-180 days')
        ORDER BY w.started_at DESC, ws.set_number ASC
        LIMIT 600`
    )
    .bind(userId, ...names, excludeWorkoutId ?? "")
    .all<WorkoutSetRow & { started_at: string; local_date: string | null }>();
  for (const name of names) {
    const rows = (results ?? []).filter((r) => r.exercise_name === name);
    const sessionIds = [...new Set(rows.map((r) => r.workout_id))];
    out.set(name, {
      last: rows.filter((r) => r.workout_id === sessionIds[0]),
      prev: rows.filter((r) => r.workout_id === sessionIds[1]),
      lastDate: rows[0]?.local_date ?? rows[0]?.started_at?.slice(0, 10) ?? null,
    });
  }
  return out;
}

export interface PrHit {
  exercise: string;
  kind: "e1rm" | "weight";
  value: number;
  previous: number;
}

/** Personal records set in `workoutId` compared to all earlier history. */
export async function detectPRs(db: D1Database, userId: string, workoutId: string): Promise<PrHit[]> {
  const w = await getWorkout(db, userId, workoutId);
  if (!w) return [];
  const names = [...new Set(w.sets.map((s) => s.exercise_name))];
  if (!names.length) return [];
  const { results } = await db
    .prepare(
      `SELECT ws.exercise_name, ws.reps, ws.weight_kg, ws.set_type FROM workout_sets ws JOIN workouts wo ON wo.id = ws.workout_id
        WHERE wo.user_id = ? AND wo.id != ? AND wo.started_at < ? AND ws.exercise_name IN (${names.map(() => "?").join(",")})`
    )
    .bind(userId, workoutId, w.started_at, ...names)
    .all<SetLike & { exercise_name: string }>();
  const hits: PrHit[] = [];
  for (const name of names) {
    const now = w.sets.filter((s) => s.exercise_name === name);
    const before = (results ?? []).filter((s) => s.exercise_name === name);
    if (before.length === 0) continue; // first time isn't a "record"
    const e1Now = bestE1rm(now);
    const e1Before = bestE1rm(before);
    const wNow = bestWeight(now);
    const wBefore = bestWeight(before);
    if (wNow > wBefore && wNow > 0) hits.push({ exercise: name, kind: "weight", value: wNow, previous: wBefore });
    else if (e1Now > e1Before * 1.005 && e1Now > 0) hits.push({ exercise: name, kind: "e1rm", value: e1Now, previous: e1Before });
  }
  return hits;
}

/** Per-session best e1RM and volume for one exercise (progress chart). */
export async function exerciseHistory(db: D1Database, userId: string, exerciseName: string, limit = 30) {
  const { results } = await db
    .prepare(
      `SELECT w.id AS workout_id, COALESCE(w.local_date, substr(w.started_at, 1, 10)) AS date, ws.reps, ws.weight_kg, ws.set_type
         FROM workout_sets ws JOIN workouts w ON w.id = ws.workout_id
        WHERE w.user_id = ? AND ws.exercise_name = ? AND w.status = 'COMPLETED'
        ORDER BY w.started_at ASC`
    )
    .bind(userId, exerciseName)
    .all<SetLike & { workout_id: string; date: string }>();
  const byWorkout = new Map<string, { date: string; sets: SetLike[] }>();
  for (const r of results ?? []) {
    const e = byWorkout.get(r.workout_id) ?? { date: r.date, sets: [] };
    e.sets.push(r);
    byWorkout.set(r.workout_id, e);
  }
  return [...byWorkout.values()].slice(-limit).map((s) => ({ date: s.date, e1rm: bestE1rm(s.sets), volume: volume(s.sets), topWeight: bestWeight(s.sets) }));
}

/** Exercises the user has logged, most frequent first (for the progress picker). */
export async function trainedExercises(db: D1Database, userId: string) {
  const { results } = await db
    .prepare(
      `SELECT ws.exercise_name AS name, COUNT(DISTINCT ws.workout_id) AS sessions FROM workout_sets ws JOIN workouts w ON w.id = ws.workout_id
        WHERE w.user_id = ? GROUP BY ws.exercise_name ORDER BY sessions DESC LIMIT 30`
    )
    .bind(userId)
    .all<{ name: string; sessions: number }>();
  return results ?? [];
}

/** Sets per muscle group with time since, for the recovery estimate. */
export async function recentMuscleLoad(db: D1Database, userId: string) {
  const { results } = await db
    .prepare(
      `SELECT e.muscle_groups, w.started_at, ws.set_type FROM workout_sets ws
         JOIN workouts w ON w.id = ws.workout_id
         LEFT JOIN exercises e ON e.id = ws.exercise_id
        WHERE w.user_id = ? AND w.started_at >= datetime('now', '-5 days')`
    )
    .bind(userId)
    .all<{ muscle_groups: string | null; started_at: string; set_type: string }>();
  const now = Date.now();
  const map = new Map<string, { hoursSince: number; sets: number }>();
  for (const r of results ?? []) {
    if (!r.muscle_groups || r.set_type === "warmup") continue;
    const hours = (now - new Date(r.started_at).getTime()) / 3_600_000;
    // primary muscle (first listed) counts fully; secondary ones half
    r.muscle_groups.split(",").forEach((m, i) => {
      const key = m.trim();
      const e = map.get(key) ?? { hoursSince: hours, sets: 0 };
      e.hoursSince = Math.min(e.hoursSince, hours);
      e.sets += i === 0 ? 1 : 0.5;
      map.set(key, e);
    });
  }
  return [...map.entries()].map(([muscle, v]) => ({ muscle, hoursSince: Math.round(v.hoursSince), sets: Math.round(v.sets * 10) / 10 }));
}

export async function workoutDates(db: D1Database, userId: string, from: string, to: string): Promise<string[]> {
  const { results } = await db
    // Older rows (and the legacy save path) have no local_date. The history list shows them,
    // so the summaries must count them too: fall back to the date part of started_at.
    .prepare(`SELECT DISTINCT COALESCE(local_date, substr(started_at, 1, 10)) AS local_date FROM workouts WHERE user_id = ? AND status = 'COMPLETED' AND COALESCE(local_date, substr(started_at, 1, 10)) BETWEEN ? AND ? ORDER BY local_date ASC`)
    .bind(userId, from, to)
    .all<{ local_date: string }>();
  return (results ?? []).map((r) => r.local_date);
}

export async function createCustomExercise(db: D1Database, userId: string, name: string, muscleGroups: string | null, equipment: string | null) {
  const id = newId("ex");
  await db
    .prepare(`INSERT INTO exercises (id, user_id, name, muscle_groups, equipment, difficulty) VALUES (?, ?, ?, ?, ?, 'intermediate')`)
    .bind(id, userId, name.trim().slice(0, 80), muscleGroups, equipment)
    .run();
  return id;
}
