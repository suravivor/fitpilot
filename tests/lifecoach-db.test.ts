// Life Coach against a real local D1 (Miniflare) with ALL migrations, including 0011:
// the loader query, the weekly cycle, the settings columns, and an assistant
// weight+waist proposal that becomes data only after in-app approval.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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

const { buildSnapshot } = await import("@/lib/coach/snapshot");
const { loadLifeCoach } = await import("@/lib/coach/engine");
const { handleTool } = await import("@/lib/connect/dispatch");
const { createToken } = await import("@/lib/connect/tokens");
const { decideProposal } = await import("@/lib/connect/proposals");
const { saveCheckIn, updateSettings } = await import("@/lib/db");

let mf: Miniflare;
const U = "usr_lc";
const profile = { age: 30, height_cm: 170, sex: "female", activity_level: "light", dietary_prefs: null, allergies: null } as never;
const snapAt = (iso: string) => buildSnapshot(db, { userId: U, locale: "he", tz: "Asia/Jerusalem", profile }, new Date(iso));

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs
      .readFileSync(path.join(dir, f), "utf8")
      .split("\n")
      .map((l) => l.replace(/--.*$/, ""))
      .join("\n")
      .split(/;\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  // Signed up Friday 2026-12-04 10:00 Israel time, with an onboarding weight.
  await db.prepare(`INSERT INTO users (id, email, password_hash, created_at) VALUES (?, 'lc@test', 'x', '2026-12-04 08:00:00')`).bind(U).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at) VALUES (?, datetime('now'))`).bind(U).run();
  await db.prepare(`INSERT INTO weight_entries (id, user_id, value_kg, measured_at, source, confidence, created_at) VALUES ('w1', ?, 82, '2026-12-04', 'REPORTED', 'HIGH', '2026-12-04 08:01:00')`).bind(U).run();
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("Life Coach on a real schema", () => {
  it("migration 0011 adds the columns with Sunday as default", async () => {
    const s = await snapAt("2026-12-04T10:00:00Z");
    expect((s.settings as { checkin_day?: number }).checkin_day).toBe(0);
  });

  it("opening: weight from onboarding counts, waist is still asked", async () => {
    const lc = (await loadLifeCoach(db, await snapAt("2026-12-04T21:00:00Z")))!;
    expect(lc.baseline.active).toBe(true);
    expect(lc.baseline.slot).toBe(1);
    expect(lc.prompt).toEqual({ mode: "baseline", needWeight: false, needWaist: true });
  });

  it("assistant proposes waist (and weight) → nothing saved until approved in-app", async () => {
    const tok = await createToken(db, U, "Instinct", ["propose:weight", "read:proposals"], 30, new Date("2026-12-05T08:00:00Z"));
    if (!tok.ok) throw new Error("token");
    const res = await handleTool(
      new Request("https://app.test/api/connect/v1/tools/propose_weight", {
        method: "POST",
        headers: { authorization: `Bearer ${tok.token}`, "content-type": "application/json" },
        body: JSON.stringify({ clientRequestId: "lc-test-0001", waistCm: 88 }),
      }),
      "propose_weight"
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { proposal: { proposalId: string; preview: { waistCm: number; kg: number | null } } };
    expect(body.proposal.preview.waistCm).toBe(88);
    expect(body.proposal.preview.kg).toBeNull();
    const before = await db.prepare(`SELECT COUNT(*) AS n FROM body_measurements WHERE user_id = ?`).bind(U).first<{ n: number }>();
    expect(before?.n).toBe(0);
    const ok = await decideProposal(db, { userId: U, tz: "Asia/Jerusalem", locale: "he" } as never, body.proposal.proposalId, "approve");
    expect(ok.ok).toBe(true);
    const after = await db.prepare(`SELECT value_cm FROM body_measurements WHERE user_id = ? AND measurement_type = 'waist'`).bind(U).first<{ value_cm: number }>();
    expect(after?.value_cm).toBe(88);
  });

  it("an empty weight proposal is rejected", async () => {
    const tok = await createToken(db, U, "Instinct 2", ["propose:weight"], 30);
    if (!tok.ok) throw new Error("token");
    const res = await handleTool(
      new Request("https://app.test/api/connect/v1/tools/propose_weight", {
        method: "POST",
        headers: { authorization: `Bearer ${tok.token}`, "content-type": "application/json" },
        body: JSON.stringify({ clientRequestId: "lc-test-empty" }),
      }),
      "propose_weight"
    );
    expect(res.status).toBe(422);
  });

  it("both done Fri/Sat → the Sunday right after is skipped; the next Sunday is open", async () => {
    // The approved waist was created "now" by the test clock; pin it to Saturday for this scenario.
    await db.prepare(`UPDATE body_measurements SET created_at = '2026-12-05 09:00:00', measured_at = '2026-12-05' WHERE user_id = ?`).bind(U).run();
    const sun = (await loadLifeCoach(db, await snapAt("2026-12-06T08:00:00Z")))!;
    expect(sun.baseline.active).toBe(false);
    expect(sun.weekly.skipReason).toBe("opening_measurements");
    const next = (await loadLifeCoach(db, await snapAt("2026-12-13T08:00:00Z")))!;
    expect(next.weekly.open).toBe(true);
    expect(next.prompt).toEqual({ mode: "weekly", needWeight: true, needWaist: true });
  });

  it("a check-in in the cycle closes the event; 'not this week' is stored and respected", async () => {
    await saveCheckIn(db, U, "2026-12-13", { energyLevel: 3, readinessLevel: 4 });
    await db.prepare(`UPDATE check_ins SET created_at = '2026-12-13 09:00:00' WHERE user_id = ?`).bind(U).run();
    const done = (await loadLifeCoach(db, await snapAt("2026-12-13T10:00:00Z")))!;
    expect(done.weekly.done).toBe(true);
    const row = await db.prepare(`SELECT readiness_level FROM check_ins WHERE user_id = ?`).bind(U).first<{ readiness_level: number }>();
    expect(row?.readiness_level).toBe(4);

    await updateSettings(db, U, { checkin_skipped_cycle: "2026-12-20" });
    const skipped = (await loadLifeCoach(db, await snapAt("2026-12-20T08:00:00Z")))!;
    expect(skipped.weekly.skipReason).toBe("user");
    expect(skipped.weekly.open).toBe(false);
  });

  it("another check-in day from settings moves the event", async () => {
    await updateSettings(db, U, { checkin_day: 3 });
    const wed = (await loadLifeCoach(db, await snapAt("2026-12-23T08:00:00Z")))!;
    expect(wed.weekly.eventDate).toBe("2026-12-23");
    expect(wed.weekly.open).toBe(true);
  });
});

describe("Israel time (not UTC) decides Friday/Saturday and Sunday", () => {
  const U2 = "usr_tz";
  const snap2 = (iso: string) => buildSnapshot(db, { userId: U2, locale: "he", tz: "Asia/Jerusalem", profile }, new Date(iso));
  beforeAll(async () => {
    // Signed up Thursday 22:00 Israel (20:00 UTC). Waist at Friday 01:30 Israel = THURSDAY 23:30 UTC.
    await db.prepare(`INSERT INTO users (id, email, password_hash, created_at) VALUES (?, 'tz@test', 'x', '2026-12-10 20:00:00')`).bind(U2).run();
    await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at) VALUES (?, datetime('now'))`).bind(U2).run();
    await db.prepare(`INSERT INTO weight_entries (id, user_id, value_kg, measured_at, source, confidence, created_at) VALUES ('w_tz', ?, 75, '2026-12-10', 'REPORTED', 'HIGH', '2026-12-10 20:05:00')`).bind(U2).run();
    await db.prepare(`INSERT INTO body_measurements (id, user_id, measurement_type, value_cm, measured_at, source, created_at) VALUES ('m_tz', ?, 'waist', 80, '2026-12-11', 'REPORTED', '2026-12-10 23:30:00')`).bind(U2).run();
  });
  it("completion at Friday 01:30 Israel (Thursday in UTC) counts as Friday → the next Sunday is skipped", async () => {
    const lc = (await loadLifeCoach(db, await snap2("2026-12-13T06:30:00Z")))!; // Sunday 08:30 Israel
    expect(lc.baseline.completedAt).toBe("2026-12-11");
    expect(lc.weekly.skipReason).toBe("opening_measurements");
  });
  it("Saturday 22:30 UTC is already Sunday 00:30 in Israel → it's the event day", async () => {
    const s = await snap2("2026-12-19T22:30:00Z");
    expect(s.today).toBe("2026-12-20");
    const lc = (await loadLifeCoach(db, s))!;
    expect(lc.weekly.isEventDay).toBe(true);
    expect(lc.weekly.eventDate).toBe("2026-12-20");
  });
  it("Sunday 23:30 Israel is still Sunday (21:30 UTC) — not the follow-up day yet", async () => {
    const lc = (await loadLifeCoach(db, await snap2("2026-12-20T21:30:00Z")))!;
    expect(lc.weekly.isEventDay).toBe(true);
    expect(lc.weekly.isFollowUpDay).toBe(false);
  });
});
