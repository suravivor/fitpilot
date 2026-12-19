// Item 6 — which messages come from the decision layer vs the earlier rules, and proof that the two can never
// both send for the same event. Real delivery loop on a real D1.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
vi.mock("@/lib/cf", () => ({ getDb: () => db, getEnv: () => ({ DB: db }), getVar: () => undefined, getAi: () => undefined, runInBackground: async () => {} }));
vi.mock("@/lib/session", () => ({ getUserId: async () => null }));

const { runForUser, SITUATIONS } = await import("@/lib/coach/engine");
const { isMvpCandidate } = await import("@/lib/coach/decide");

let mf: Miniflare;
const U = "usr_mech";
const tick = { userId: U, locale: "he" as const, tz: "Asia/Jerusalem", name: null, profile: { age: 35, height_cm: 175, sex: "male", activity_level: "moderate", dietary_prefs: null, allergies: null, training_days_per_week: 3 } };
beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const f of fs.readdirSync(path.join(__dirname, "../migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(__dirname, "../migrations", f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'm@test', 'x')`).bind(U).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), 'Asia/Jerusalem')`).bind(U).run();
  await db.prepare(`INSERT INTO workouts (id, user_id, name, started_at, local_date, status) VALUES ('wk_m', ?, 'A', '2026-12-05T08:00:00Z', '2026-12-05', 'COMPLETED')`).bind(U).run();
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe("origin of every coach message, and no double send between the mechanisms", () => {
  it("one real run produces messages from both mechanisms, each marked with its origin", async () => {
    // Thursday 10:00 Israel: the morning brief (rules) + an unexplained training gap (decision layer → a question).
    for (const at of ["2026-12-10T08:00:00Z", "2026-12-10T08:05:00Z", "2026-12-10T08:06:00Z"]) await runForUser(db, tick, new Date(at), false);
    const { results } = await db.prepare(`SELECT dedupe_key, data_json FROM coach_messages WHERE user_id = ?`).bind(U).all<{ dedupe_key: string; data_json: string }>();
    const rows = (results ?? []).map((r) => ({ key: r.dedupe_key, data: JSON.parse(r.data_json) as { origin?: string; decision?: unknown } }));
    expect(rows.some((r) => r.data.origin === "rules")).toBe(true);
    expect(rows.some((r) => r.data.origin === "decision_engine")).toBe(true);
    for (const r of rows) {
      // Nutrition/workout topics are owned by the decision layer: never sent raw by the earlier rules.
      if (isMvpCandidate({ dedupeKey: r.key })) expect(r.data).toMatchObject({ origin: "decision_engine", decision: expect.anything() });
      else expect(r.data.origin).toBe("rules");
    }
    // Three runs (cron + app opens) → each event exactly once.
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });
  it("ownership table: every detector prefix belongs to exactly one mechanism", () => {
    const decision = ["protein", "calories", "nolog", "workout", "missed", "accountability"];
    const rules = ["morning", "water", "weigh", "checkin", "evening", "quiet", "progress", "plateau", "trendlow", "pr"];
    for (const p of decision) expect(isMvpCandidate({ dedupeKey: `${p}:x` })).toBe(true);
    for (const p of rules) expect(isMvpCandidate({ dedupeKey: `${p}:x` })).toBe(false);
    // Where an old rule and the decision layer describe the SAME situation, only one may speak a day.
    expect(SITUATIONS.logging).toEqual(["quiet", "nolog"]);
  });
});
