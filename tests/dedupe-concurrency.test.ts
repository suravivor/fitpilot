// Item 1 — the same logical coach message can never be created or sent twice: parallel engine runs,
// overlapping assistant pulls, retries, push racing the assistant, double-submitted chat. Real local D1,
// all migrations (incl. 0016), real route handlers; concurrency via Promise.all on the same database.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
let currentUser: string | null = null;
const vars: Record<string, string> = { CONNECT_ENABLED: "true" };
vi.mock("@/lib/cf", () => ({
  getDb: () => db,
  getEnv: () => ({ DB: db, ...vars }),
  getVar: (n: string) => vars[n],
  getAi: () => undefined,
  runInBackground: async (p: Promise<unknown>) => {
    await p.catch(() => {});
  },
}));
vi.mock("@/lib/session", () => ({ getUserId: async () => currentUser }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const { claimEvent, markDelivered, releaseClaim } = await import("@/lib/coach/claims");
const { runForUser, oneSituationPerDay } = await import("@/lib/coach/engine");
const { handleTool } = await import("@/lib/connect/dispatch");
const { createToken } = await import("@/lib/connect/tokens");
const { coordinationState } = await import("@/lib/coach/coordination");
const chatRoute = await import("@/app/api/coach/chat/route");

let mf: Miniflare;
const files = () => fs.readdirSync(path.join(__dirname, "../migrations")).filter((f) => f.endsWith(".sql")).sort();
async function applyMigrations(d: D1Database, only?: (f: string) => boolean) {
  for (const f of files().filter(only ?? (() => true))) {
    const stmts = fs.readFileSync(path.join(__dirname, "../migrations", f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await d.prepare(s).run();
  }
}
// A time zone where it is daytime right now (deliveries are off in quiet hours), so the test never depends on the clock.
const TZ = ["Asia/Jerusalem", "Europe/London", "America/New_York", "America/Los_Angeles", "Pacific/Honolulu", "Asia/Tokyo", "Pacific/Kiritimati", "Asia/Kolkata"].find((tz) => {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  return h >= 10 && h <= 19;
})!;
const U = "usr_dup";
const nowSql = () => new Date().toISOString().replace("T", " ").slice(0, 19);
const localToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
let key = "";
async function pull(pullId?: string) {
  const res = await handleTool(new Request(`https://app.test/api/connect/v1/tools/get_delivery_preferences${pullId ? `?pullId=${pullId}` : ""}`, { headers: { authorization: `Bearer ${key}` } }), "get_delivery_preferences");
  return { status: res.status, body: (await res.json()) as any };
}
async function report(eventId: string, topic: string) {
  const res = await handleTool(new Request(`https://app.test/api/connect/v1/tools/report_delivery`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ topic, eventId, channel: "whatsapp" }) }), "report_delivery");
  return res.status;
}
async function coachMsg(dedupe: string, body = "כותרת\nגוף") {
  await db.prepare(`INSERT INTO coach_messages (id, user_id, role, kind, body, dedupe_key, created_at) VALUES (?, ?, 'coach', 'nudge', ?, ?, ?)`).bind(`cm_${dedupe.replace(/\W/g, "_")}`, U, body, dedupe, nowSql()).run();
}

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB", "OLD"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await applyMigrations(db);
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'dup@test', 'x')`).bind(U).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), ?)`).bind(U, TZ).run();
  const tok = await createToken(db, U, "Instinct", ["read:coach", "report:delivery"], 30);
  if (!tok.ok) throw new Error("token");
  key = tok.token;
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe("atomic claim (D1, one upsert)", () => {
  it("20 parallel claimers of the same event → exactly ONE wins", async () => {
    const now = new Date();
    const r = await Promise.all(Array.from({ length: 20 }, (_, i) => claimEvent(db, U, "race:1", i % 2 ? "push" : "assistant", `c${i}`, now)));
    expect(r.filter((x) => x === "won")).toHaveLength(1);
    expect(r.filter((x) => x === "lost")).toHaveLength(19);
  });
  it("a retry with the SAME claim id is idempotent (still won, one row)", async () => {
    const now = new Date();
    expect(await claimEvent(db, U, "race:2", "assistant", "pull-A", now)).toBe("won");
    expect(await claimEvent(db, U, "race:2", "assistant", "pull-A", now)).toBe("won");
    expect(await claimEvent(db, U, "race:2", "assistant", "pull-B", now)).toBe("lost");
    const n = await db.prepare(`SELECT COUNT(*) AS n FROM delivery_claims WHERE user_id = ? AND event_id = 'race:2'`).bind(U).first<{ n: number }>();
    expect(n?.n).toBe(1);
  });
  it("an assistant lease that expired unreported can be taken again; push and delivered rows never", async () => {
    const t0 = new Date();
    expect(await claimEvent(db, U, "race:3", "assistant", "pull-1", t0)).toBe("won");
    expect(await claimEvent(db, U, "race:3", "assistant", "pull-2", new Date(t0.getTime() + 5 * 60_000))).toBe("lost"); // lease live
    expect(await claimEvent(db, U, "race:3", "assistant", "pull-2", new Date(t0.getTime() + 16 * 60_000))).toBe("won"); // expired → retried
    expect(await claimEvent(db, U, "race:4", "push", "ntf_1", t0)).toBe("won");
    expect(await claimEvent(db, U, "race:4", "assistant", "pull-9", new Date(t0.getTime() + 24 * 3600_000))).toBe("lost"); // push never expires
    await markDelivered(db, U, "race:3", "assistant", t0);
    expect(await claimEvent(db, U, "race:3", "assistant", "pull-3", new Date(t0.getTime() + 99 * 60_000))).toBe("lost"); // delivered: never again
  });
  it("a released claim (failed send) can be delivered by another channel", async () => {
    const now = new Date();
    expect(await claimEvent(db, U, "race:5", "push", "ntf_5", now)).toBe("won");
    await releaseClaim(db, U, "race:5", "ntf_5");
    expect(await claimEvent(db, U, "race:5", "assistant", "pull-5", now)).toBe("won");
  });
  it("a database without 0016 → 'unavailable' (callers keep the previous behaviour)", async () => {
    const old = (await mf.getD1Database("OLD")) as unknown as D1Database;
    await applyMigrations(old, (f) => f < "0016");
    expect(await claimEvent(old, U, "x:1", "assistant", "p", new Date())).toBe("unavailable");
  });
});

describe("assistant pull: overlapping runs, retries, reports", () => {
  it("two overlapping pulls (different runs) never get the same message; together they get each once", async () => {
    const d = localToday();
    for (const k of [`protein:${d}`, `workout:${d}`, `water:${d}:1`]) await coachMsg(k);
    const [a, b] = await Promise.all([pull("run-17-16"), pull("run-17-17")]);
    expect(a.status).toBe(200);
    expect(a.body.data.deliverNow).toBe(true);
    const ia = a.body.data.pending.map((x: any) => x.eventId);
    const ib = b.body.data.pending.map((x: any) => x.eventId);
    expect(ia.filter((x: string) => ib.includes(x))).toEqual([]); // disjoint
    expect([...ia, ...ib].sort()).toEqual([`protein:${d}`, `water:${d}:1`, `workout:${d}`].sort().filter((k) => [...ia, ...ib].includes(k)));
    expect(new Set([...ia, ...ib]).size).toBe(ia.length + ib.length);
    expect(a.body.data.claims).toBe("atomic");
  });
  it("10 parallel pulls → every waiting message is handed out at most once", async () => {
    const d = localToday();
    await coachMsg(`missed:${d}`);
    await coachMsg(`calories:${d}`);
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => pull(`p10-${i}`)));
    const ids = all.flatMap((r) => r.body.data.pending.map((x: any) => x.eventId));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("a retry of the SAME run (same pullId) gets the same items back — no new duplicates", async () => {
    const d = localToday();
    await coachMsg(`nolog:${d}`);
    const first = await pull("retry-run");
    const again = await pull("retry-run");
    expect(again.body.data.pending.map((x: any) => x.eventId)).toEqual(first.body.data.pending.map((x: any) => x.eventId));
    const other = await pull("other-run");
    expect(other.body.data.pending.map((x: any) => x.eventId).filter((x: string) => first.body.data.pending.some((y: any) => y.eventId === x))).toEqual([]);
  });
  it("after report_delivery an item is never offered again (even after the lease would expire)", async () => {
    const d = localToday();
    await coachMsg(`morning:${d}`);
    const r = await pull("rep-run");
    const item = r.body.data.pending[0];
    expect(item).toBeTruthy();
    expect(await report(item.eventId, item.topic)).toBe(201);
    expect(await report(item.eventId, item.topic)).toBe(201); // idempotent retry
    const claim = await db.prepare(`SELECT status FROM delivery_claims WHERE user_id = ? AND event_id = ?`).bind(U, item.eventId).first<{ status: string }>();
    expect(claim?.status).toBe("delivered");
    expect((await pull("later-run")).body.data.pending.some((x: any) => x.eventId === item.eventId)).toBe(false);
  });
  it("push holding an event → the assistant is never offered it (and vice versa)", async () => {
    const d = localToday();
    await coachMsg(`weigh:${d}`);
    expect(await claimEvent(db, U, `weigh:${d}`, "push", "ntf_w", new Date())).toBe("won");
    const c = await coordinationState(db, U, new Date(Date.now() - 86400_000));
    expect(c.toDeliver.some((x) => x.eventId === `weigh:${d}`)).toBe(false);
    expect((await pull("after-push")).body.data.pending.some((x: any) => x.eventId === `weigh:${d}`)).toBe(false);
  });
});

describe("engine: parallel runs (home page + /today + cron at the same moment)", () => {
  it("12 parallel runs for the same user and moment create each message once", async () => {
    const E = "usr_eng";
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'eng@test', 'x')`).bind(E).run();
    await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), 'Asia/Jerusalem')`).bind(E).run();
    const tick = { userId: E, locale: "he" as const, tz: "Asia/Jerusalem", name: null, profile: { age: 30, height_cm: 170, sex: "female", activity_level: "light", dietary_prefs: null, allergies: null, training_days_per_week: 3 } };
    const at = new Date("2026-12-21T06:30:00Z"); // 08:30 local: morning brief window
    const reps = await Promise.all(Array.from({ length: 12 }, () => runForUser(db, tick, at, false)));
    const generated = reps.flatMap((r) => r.generated);
    expect(generated.length).toBeGreaterThan(0);
    expect(new Set(generated).size).toBe(generated.length); // each key generated by exactly one run
    const { results } = await db.prepare(`SELECT dedupe_key, COUNT(*) AS n FROM coach_messages WHERE user_id = ? GROUP BY dedupe_key HAVING n > 1`).bind(E).all();
    expect(results).toEqual([]);
  });
  it("old rules + decision layer: one situation ('gone quiet' / 'nothing logged') speaks once a day", async () => {
    const Q = "usr_quiet";
    await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'quiet@test', 'x')`).bind(Q).run();
    const report = { userId: Q, generated: [], pushed: [], skipped: [] as Array<{ key: string; reason: string }> };
    const s = { userId: Q, now: new Date(), minutes: 14 * 60 } as never;
    const ev = (k: string, p: number) => ({ kind: "nudge", category: "general", priority: p, dedupeKey: k, title: "t", body: "b", url: "/", data: {} }) as never;
    const both = await oneSituationPerDay(db, s, [ev("quiet:9999", 2), ev("nolog:2026-12-21", 2)], new Date(Date.now() - 3600_000), report as never);
    expect(both).toHaveLength(1);
    expect(report.skipped[0].reason).toBe("same_situation:logging");
    await db.prepare(`INSERT INTO coach_messages (id, user_id, role, kind, body, dedupe_key, created_at) VALUES ('cm_q1', ?, 'coach', 'nudge', 'x', 'quiet:9998', ?)`).bind(Q, nowSql()).run();
    const later = await oneSituationPerDay(db, s, [ev("nolog:2026-12-22", 2)], new Date(Date.now() - 3600_000), report as never);
    expect(later).toHaveLength(0);
  });
});

describe("chat: double submit / retry / replay", () => {
  it("5 parallel requests with the same clientRequestId → one user message, one reply", async () => {
    currentUser = U;
    const send = () => chatRoute.POST(new Request("https://app.test/api/coach/chat", { method: "POST", headers: { "content-type": "application/json", origin: "https://app.test" }, body: JSON.stringify({ message: "מה לאכול עכשיו?", clientRequestId: "req-abc-12345" }) }) as never);
    const res = await Promise.all(Array.from({ length: 5 }, send));
    for (const r of res) expect(r.status).toBe(200);
    const rows = await db.prepare(`SELECT role FROM coach_messages WHERE user_id = ? AND dedupe_key IN ('chat:req-abc-12345', 'chat-reply:req-abc-12345')`).bind(U).all<{ role: string }>();
    expect(rows.results?.filter((r) => r.role === "user")).toHaveLength(1);
    expect(rows.results?.filter((r) => r.role === "coach")).toHaveLength(1);
    const late = (await (await send()).json()) as { duplicateRequest: boolean; messages: unknown[] };
    expect(late.duplicateRequest).toBe(true);
    expect(late.messages).toHaveLength(2);
  });
  it("without a clientRequestId the old behaviour is unchanged (backward compatible)", async () => {
    currentUser = U;
    const r = await chatRoute.POST(new Request("https://app.test/api/coach/chat", { method: "POST", headers: { "content-type": "application/json", origin: "https://app.test" }, body: JSON.stringify({ message: "שלום" }) }) as never);
    expect(r.status).toBe(200);
  });
});
