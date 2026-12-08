// Hybrid coach — acceptance tests (spec §11). They prove understanding, not only plumbing:
// the same numbers lead to different decisions when the surrounding picture differs, and
// silence is tested as carefully as sending. Pure tests use the decision layer directly;
// the end-to-end ones run the real delivery loop on a local D1 with ALL migrations.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "@/lib/coach/snapshot";
import type { CoachEvent } from "@/lib/coach/rules";

let db: D1Database;
const vars: Record<string, string> = { CONNECT_ENABLED: "true" };
vi.mock("@/lib/cf", () => ({
  getDb: () => db,
  getEnv: () => ({ DB: db, ...vars }),
  getVar: (n: string) => vars[n],
  runInBackground: async (p: Promise<unknown>) => {
    await p.catch(() => {});
  },
}));
vi.mock("@/lib/session", () => ({ getUserId: async () => null }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const { decideAll, decideOne, whyText } = await import("@/lib/coach/decide");
const { reviewDecision, validateReview, worthReview } = await import("@/lib/coach/decide-ai");
const { autoSaveEligible } = await import("@/lib/connect/context-policy");
const { windowStartMinutes, decisionOutcomes } = await import("@/lib/coach/decision-store");
const { runForUser } = await import("@/lib/coach/engine");
const { handleTool } = await import("@/lib/connect/dispatch");
const { createToken } = await import("@/lib/connect/tokens");
const { coordinationState } = await import("@/lib/coach/coordination");

// ── Pure fixtures ──────────────────────────────────────────────────────────
// Monday 2026-12-07, 15:00 Israel. Plan: 3 workouts a week; last workout Saturday → today is a training day.
function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    userId: "u1", locale: "he", tz: "Asia/Jerusalem", name: null, now: new Date("2026-12-07T13:00:00Z"), today: "2026-12-07", minutes: 15 * 60, weekday: 1,
    goal: { goal_type: "weight_loss" } as Snapshot["goal"],
    target: { calories_kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60 } as Snapshot["target"],
    todayTotals: { calories: 900, protein: 50, carbs: 100, fat: 30 }, todayMeals: 2, lastMealMinutesAgo: 120,
    days14: onTarget, loggedDays7: 5, avgProtein7: 140, avgCalories7: 1900, weights: [],
    trend: { latest: 80, trend: 80, kgPerWeek: null, lastWeighIn: "2026-12-06", daysSinceWeighIn: 1 },
    plan: null, nextDay: null, trainingDaysPerWeek: 3, workoutsThisWeek: 0, workoutToday: false, lastWorkoutDate: "2026-12-05", workoutDates: ["2026-12-05"],
    consecutiveTrainingDays: 0, habitsToday: null, waterGoalMl: 2500,
    settings: { proactive_coaching_enabled: 1, notifications_enabled: 1, quiet_hours_start: null, quiet_hours_end: null, user_id: "u1", morning_time: "08:00", evening_time: "21:00" } as Snapshot["settings"],
    commitments: [], memory: [], profile: { age: 30, height_cm: 170, sex: "female", activity_level: "light", dietary_prefs: null, allergies: null },
    ...over,
  } as Snapshot;
}
const day = (date: string, protein: number, calories = 1900) => ({ date, calories, protein, carbs: 1, fat: 1, meals: 3 });
const onTarget = [day("2026-12-04", 145), day("2026-12-05", 140), day("2026-12-06", 150)] as Snapshot["days14"];
const lowTrend = [day("2026-12-04", 90), day("2026-12-05", 95), day("2026-12-06", 100)] as Snapshot["days14"];
const REST = { lastWorkoutDate: "2026-12-06", workoutDates: ["2026-12-06"], workoutsThisWeek: 1 }; // trained yesterday → rest day
const ev = (dedupeKey: string, priority = 3, data: Record<string, unknown> = {}): CoachEvent => ({ kind: "nudge", category: dedupeKey.startsWith("protein") || dedupeKey.startsWith("calories") ? "nutrition" : "workout", priority, dedupeKey, title: "t", body: "b", url: "/", data });
const protein = ev("protein:2026-12-07", 4, { proteinLeft: 100, caloriesLeft: 1100 });
const ctxMem = (domains: string[], text = "נסיעת עבודה עד שישי, רק חדר כושר של המלון") =>
  ({ id: "mem_ctx1", kind: "constraint", content: text, source: "assistant", created_at: "2026-12-06 10:00:00", domains: JSON.stringify(domains), approval: "auto_policy", starts_at: "2026-12-06T10:00:00.000Z", expires_at: "2026-12-12T22:00:00.000Z" }) as Snapshot["memory"][number];
const one = (s: Snapshot, e: CoachEvent, history = []) => decideOne(s, e, history);

describe("§11 understanding, not only plumbing", () => {
  it("1. the same nutrition numbers on a training day vs a rest day → different decisions", () => {
    const training = one(snap(), protein);
    const rest = one(snap(REST), protein);
    expect(training.verdict).toBe("send");
    expect(training.reasonCode).toBe("training_day");
    expect(rest.verdict).toBe("silence");
    expect(rest.reasonCode).toBe("single_day");
  });

  it("2. a missed workout with an approved travel context ≠ a missed workout with no explanation", () => {
    const s = snap({ minutes: 10 * 60, lastWorkoutDate: "2026-12-02", workoutDates: ["2026-12-02"] });
    const missed = ev("missed:2026-12-02");
    const unexplained = one(s, missed);
    const travelling = one({ ...s, memory: [ctxMem(["fitness"])] }, missed);
    expect(unexplained.verdict).toBe("ask");
    expect(unexplained.question).toMatch(/מה עצר/);
    expect(travelling.verdict).toBe("silence");
    expect(travelling.reasonCode).toBe("context_explains");
    expect(travelling.contexts[0].text).toMatch(/נסיעת עבודה/);
  });

  it("3. short sleep / low energy change the training recommendation (when the data exists)", () => {
    const w = ev("workout:2026-12-07");
    expect(one(snap(), w).verdict).toBe("send");
    const tired = one(snap({ habitsToday: { local_date: "2026-12-07", sleep_hours: 5, energy: 2, water_ml: null, hunger: null, mood: null, soreness: null } }), w);
    expect(tired.verdict).toBe("modify");
    expect(tired.reasonCode).toBe("fatigue");
    expect(tired.factIds).toEqual(expect.arrayContaining(["sleep_last_night", "energy_today"]));
    expect(tired.action).toMatch(/קל/);
  });

  it("4. one low-protein day does not necessarily produce a message", () => {
    expect(one(snap(REST), protein).verdict).toBe("silence");
  });

  it("5. a low-protein TREND over several days changes the decision", () => {
    const d = one(snap({ ...REST, days14: lowTrend }), protein);
    expect(d.verdict).toBe("send");
    expect(d.reasonCode).toBe("trend");
    expect(d.factIds).toEqual(expect.arrayContaining(["protein_d1", "protein_d2", "protein_d3"]));
    expect(d.trends.length).toBe(1);
  });

  it("6. a recommendation already followed today is not sent again as if open", () => {
    const d = decideOne(snap({ days14: lowTrend }), protein, [{ topic: "protein", localDate: "2026-12-07", status: "done", outcome: "followed" }]);
    expect(d.verdict).toBe("silence");
    expect(d.reasonCode).toBe("already_handled");
  });

  it("8. missing information → a question or silence, never an invented reason", () => {
    expect(one(snap({ todayMeals: 1 }), protein)).toMatchObject({ verdict: "silence", reasonCode: "incomplete_day" });
    expect(one(snap({ target: null }), protein)).toMatchObject({ verdict: "silence", reasonCode: "no_target" });
    expect(one(snap({ loggedDays7: 1 }), protein)).toMatchObject({ verdict: "silence", reasonCode: "sparse_logging" });
    const gap = one(snap({ minutes: 10 * 60, lastWorkoutDate: "2026-12-02", workoutDates: ["2026-12-02"] }), ev("missed:2026-12-02"));
    expect(gap.verdict).toBe("ask"); // the cause is unknown: asked, not assumed
    expect(gap.reason).toMatch(/no known reason/);
  });

  it("9. several issues on the same day → ONE message (two domains folded), the rest silent", () => {
    const s = snap({ days14: lowTrend, todayTotals: { calories: 1850, protein: 50, carbs: 100, fat: 30 } });
    const out = decideAll({ s, candidates: [protein, ev("calories:2026-12-07", 3, { caloriesLeft: 150 }), ev("workout:2026-12-07", 3)], history: [], windowUsed: false });
    const speaking = out.filter((d) => d.verdict !== "silence");
    expect(speaking).toHaveLength(1);
    expect(speaking[0].eventId).toBe("protein:2026-12-07");
    expect(speaking[0].merged).toEqual(["workout:2026-12-07"]); // the other domain rides along
    expect(out.find((d) => d.eventId === "calories:2026-12-07")!.reasonCode).toBe("one_per_window");
    // A message already went out in this delivery window → everything stays silent.
    expect(decideAll({ s, candidates: [protein], history: [], windowUsed: true }).every((d) => d.verdict === "silence")).toBe(true);
    // Windows follow the pull times (10:30 / 13:45 / 20:45).
    expect(windowStartMinutes(["10:30", "13:45", "20:45"], 15 * 60)).toBe(13 * 60 + 45);
    expect(windowStartMinutes(["10:30", "13:45", "20:45"], 9 * 60)).toBe(0);
  });

  it("10. (pure) an event already said today — as a lead or folded in — is not said again", () => {
    const out = decideAll({ s: snap({ days14: lowTrend }), candidates: [protein], history: [], windowUsed: false, coveredToday: ["protein:2026-12-07"] });
    expect(out[0]).toMatchObject({ verdict: "silence", reasonCode: "already_sent" });
  });

  it("12. (pure) relevant personal context changes the decision when there is a basis", () => {
    const d = one(snap({ days14: lowTrend, memory: [ctxMem(["nutrition"], "חתונה הערב")] }), protein);
    expect(d.verdict).toBe("modify");
    expect(d.reasonCode).toBe("context_adjusted");
    // A context in an unrelated domain is NOT used for a nutrition decision; free text is never interpreted.
    expect(one(snap({ days14: lowTrend, memory: [ctxMem(["work"])] }), protein).verdict).toBe("send");
    expect(one(snap({ days14: lowTrend, memory: [{ ...ctxMem([]), domains: null }] }), protein).verdict).toBe("send");
  });

  it("14. a context outside the auto-save domains keeps waiting for approval (policy)", () => {
    expect(autoSaveEligible({ domains: ["work"] })).toBe(false);
    expect(autoSaveEligible({ domains: ["fitness", "health"] })).toBe(false);
    expect(autoSaveEligible({})).toBe(false);
    expect(autoSaveEligible({ domains: ["sleep", "water"] })).toBe(true);
  });

  it("15. every datum in a decision package is traceable to its source and date", () => {
    const scenarios = [
      one(snap(), protein),
      one(snap({ ...REST, days14: lowTrend }), protein),
      one(snap({ days14: lowTrend, memory: [ctxMem(["nutrition"])] }), protein),
      one(snap({ minutes: 10 * 60, lastWorkoutDate: "2026-12-02", workoutDates: ["2026-12-02"] }), ev("missed:2026-12-02")),
      one(snap({ habitsToday: { local_date: "2026-12-07", sleep_hours: 5, energy: null, water_ml: null, hunger: null, mood: null, soreness: null } }), ev("workout:2026-12-07")),
    ];
    for (const d of scenarios) {
      const ids = new Set(d.facts.map((f) => f.id));
      for (const id of d.factIds) expect(ids.has(id)).toBe(true);
      for (const f of d.facts) {
        expect(["user_log", "measurement", "user_report", "assistant_context", "plan", "target", "computed", "coach_history"]).toContain(f.source);
        expect(f.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      for (const c of d.contexts) expect(d.facts.some((f) => f.id === `ctx_${c.id}` && f.source === "assistant_context")).toBe(true);
      expect(d.reason.length).toBeGreaterThan(5);
      expect(whyText(snap(), d).length).toBeGreaterThan(5);
    }
    // Assistant context is labelled as such in the user's explanation, never as a measurement.
    expect(whyText(snap(), scenarios[2])).toMatch(/מהעוזרת, לא אושר ידנית/);
  });
});

describe("AI review (existing binding, off by default): bounded, validated, falls back", () => {
  const base = one(snap({ days14: lowTrend, memory: [ctxMem(["nutrition"])] }), protein); // modify, with context → worth reviewing
  it("is called only when there is a real choice", () => {
    expect(worthReview(base)).toBe(true);
    expect(worthReview(one(snap(REST), protein))).toBe(false); // silence
    expect(worthReview(one(snap({ ...REST, days14: lowTrend, todayMeals: 3 }), protein))).toBe(true); // medium confidence
    expect(worthReview({ ...base, contexts: [], confidence: "high" })).toBe(false);
  });
  it("a valid answer citing real facts is applied (and marked rules+ai)", async () => {
    const r = await reviewDecision(base, async () => ({ text: '{"verdict":"silence","factIds":["protein_today","protein_target"],"reason":"50 of 150 g, but the wedding tonight matters more"}', model: "m" }));
    expect(r.review).toBe("applied");
    expect(r.decision).toMatchObject({ verdict: "silence", engine: "rules+ai", action: null });
  });
  it("invented numbers, unknown facts, unavailable verdicts and bad JSON are rejected → the rules' decision stands", () => {
    expect(validateReview(base, '{"verdict":"send","factIds":["protein_today"],"reason":"you need 70 g more"}')).toEqual({ ok: false, code: "uncited_number" });
    expect(validateReview(base, '{"verdict":"send","factIds":["vo2max"],"reason":"fine to send"}')).toEqual({ ok: false, code: "unknown_fact" });
    expect(validateReview(base, '{"verdict":"ask","factIds":["protein_today"],"reason":"ask"}')).toEqual({ ok: false, code: "verdict_not_available" }); // no question for protein
    expect(validateReview(base, "sure! send it")).toEqual({ ok: false, code: "no_json" });
    expect(validateReview(base, '{"verdict":"shout","factIds":["protein_today"],"reason":"x"}')).toEqual({ ok: false, code: "schema" });
  });
  it("a failing model never produces a message on a guess", async () => {
    const r = await reviewDecision(base, async () => {
      throw new Error("timeout");
    });
    expect(r).toEqual({ decision: base, review: "ai_error" });
    const empty = await reviewDecision(base, async () => ({ text: "", model: null }));
    expect(empty.decision).toBe(base);
  });
});

// ── End to end on a real schema ───────────────────────────────────────────────
let mf: Miniflare;
const A = "usr_alone"; // no assistant connected
const B = "usr_inst"; // Instinct connected, sends a travel context
const tick = (userId: string) => ({ userId, locale: "he" as const, tz: "Asia/Jerusalem", name: null, profile: { age: 35, height_cm: 175, sex: "male", activity_level: "moderate", dietary_prefs: null, allergies: null, training_days_per_week: 3 } });
const THU_10 = new Date("2026-12-10T08:00:00Z"); // Thursday 10:00 Israel; last workout Saturday → missed-workout check
const msgsFor = (u: string, key: string) => db.prepare(`SELECT * FROM coach_messages WHERE user_id = ? AND dedupe_key = ?`).bind(u, key).all<any>().then((r) => r.results ?? []);
async function call(tool: string, key: string, body: unknown) {
  const res = await handleTool(new Request(`https://app.test/api/connect/v1/tools/${tool}`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }), tool);
  return { status: res.status, body: (await res.json()) as any };
}

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  for (const u of [A, B]) {
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')`).bind(u, `${u}@test`).run();
    await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), 'Asia/Jerusalem')`).bind(u).run();
    await db.prepare(`INSERT INTO workouts (id, user_id, name, started_at, local_date, status) VALUES (?, ?, 'A', '2026-12-05T08:00:00Z', '2026-12-05', 'COMPLETED')`).bind(`wk_${u}`, u).run();
  }
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe("§11 end to end (real delivery loop, real D1)", () => {
  it("11. without Instinct, FitPilot decides on its own: an unexplained gap → one question, with its reasons", async () => {
    const rep = await runForUser(db, tick(A), THU_10, false);
    expect(rep.decisions).toContainEqual({ eventId: "missed:2026-12-05", verdict: "ask", reasonCode: "unexplained_gap", engine: "rules" });
    const [m] = await msgsFor(A, "missed:2026-12-05");
    const d = JSON.parse(m.data_json).decision;
    expect(m.body).toMatch(/מה עצר את האימונים/);
    expect(d.verdict).toBe("ask");
    expect(d.why).toMatch(/עברו יותר ימים מהקצב של התוכנית/);
    expect(d.facts.find((f: any) => f.id === "last_workout")).toMatchObject({ value: "2026-12-05", source: "user_log", date: "2026-12-05" });
  });

  it("10. the same event is never delivered twice (re-run, same moment)", async () => {
    await runForUser(db, tick(A), THU_10, false);
    await runForUser(db, tick(A), new Date(THU_10.getTime() + 20 * 60_000), false);
    expect(await msgsFor(A, "missed:2026-12-05")).toHaveLength(1);
  });

  it("12. with Instinct: an auto-saved travel context (fitness) turns the same gap into silence", async () => {
    const tok = await createToken(db, B, "Instinct", ["propose:context", "read:coach", "report:delivery"], 30);
    if (!tok.ok) throw new Error("token");
    const r = await call("propose_context", tok.token, { clientRequestId: "hyb-travel-01", type: "event", text: "נסיעת עבודה עד שישי, רק חדר כושר של המלון", domains: ["fitness"], startsAt: "2026-12-07", endsAt: "2026-12-11" });
    expect(r.body.approvalRequired).toBe(false);
    const rep = await runForUser(db, tick(B), THU_10, false);
    expect(rep.decisions).toContainEqual({ eventId: "missed:2026-12-05", verdict: "silence", reasonCode: "context_explains", engine: "rules" });
    expect(rep.skipped).toContainEqual({ key: "missed:2026-12-05", reason: "decision:context_explains" });
    expect(await msgsFor(B, "missed:2026-12-05")).toHaveLength(0);
  });

  it("7. once that context expires it no longer affects the decision", async () => {
    const rep = await runForUser(db, tick(B), new Date("2026-12-13T08:00:00Z"), false); // Sunday, context ended Friday
    expect(rep.decisions).toContainEqual({ eventId: "missed:2026-12-05", verdict: "ask", reasonCode: "unexplained_gap", engine: "rules" });
  });

  it("Instinct receives the decision package (verdict, why, facts with sources) with the item to deliver", async () => {
    const tok = await createToken(db, A, "Instinct A", ["read:coach", "report:delivery"], 30);
    if (!tok.ok) throw new Error("token");
    const c = await coordinationState(db, A, new Date("2026-12-01T00:00:00Z")); // messages carry the real creation clock
    const item = c.toDeliver.find((x) => x.eventId === "missed:2026-12-05") as any;
    expect(item.decision).toMatchObject({ verdict: "ask", topic: "missed_workout", engine: "rules" });
    expect(item.decision.question).toMatch(/מה עצר/);
    expect(item.decision.options).toBeUndefined(); // internal option list is not exposed
  });

  it("13. Instinct cannot change facts, the decision or goals through delivery or phrasing", async () => {
    const tok = await createToken(db, A, "Instinct A2", ["report:delivery", "propose:context"], 30);
    if (!tok.ok) throw new Error("token");
    const [before] = await msgsFor(A, "missed:2026-12-05");
    // Trying to slip facts / a verdict / a text into a delivery report is refused outright (strict schema).
    const tamper = await call("report_delivery", tok.token, { topic: "missed_workout", channel: "whatsapp", eventId: "missed:2026-12-05", outcome: "accepted", verdict: "silence", facts: [{ id: "last_workout", value: "2026-12-09" }], body: "you trained yesterday" });
    expect(tamper.status).toBe(400);
    // A proper report records the delivery and the answer — and still leaves the decision untouched.
    const r = await call("report_delivery", tok.token, { topic: "missed_workout", channel: "whatsapp", eventId: "missed:2026-12-05", outcome: "accepted" });
    expect(r.status).toBe(201);
    const [after] = await msgsFor(A, "missed:2026-12-05");
    expect(after.data_json).toBe(before.data_json);
    expect(after.body).toBe(before.body);
    expect((await call("report_delivery", tok.token, { topic: "missed_workout", channel: "whatsapp", eventId: "missed:2026-12-05", outcome: "done" })).status).toBe(400);
    // A "context" claiming a new goal is only context: no target is created or changed.
    await call("propose_context", tok.token, { clientRequestId: "hyb-goal-01", type: "preference", text: "היעד החדש: 1200 קלוריות", domains: ["nutrition"] });
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM nutrition_targets WHERE user_id = ?`).bind(A).first<{ n: number }>())!.n).toBe(0);
  });

  it("the outcome chain keeps sent / read / answered / done apart (answered ≠ done)", async () => {
    const out = await decisionOutcomes(db, A, "2026-12-01 00:00:00");
    const o = out.find((x) => x.eventId === "missed:2026-12-05")!;
    expect(o).toMatchObject({ topic: "missed_workout", verdict: "ask", read: false, answered: "accepted", done: null });
  });
});
