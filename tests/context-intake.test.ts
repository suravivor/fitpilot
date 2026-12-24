// propose_context domain policy (0015) on a real local D1 with ALL migrations:
// fitness/nutrition/sleep/water → saved directly (marked as from the assistant);
// anything else → the unchanged approval path. Validity window, provenance,
// idempotency, backward compatibility, and that saved context reaches the snapshot.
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

const { handleTool } = await import("@/lib/connect/dispatch");
const { createToken } = await import("@/lib/connect/tokens");
const { decideProposal } = await import("@/lib/connect/proposals");
const { buildSnapshot, factSheet } = await import("@/lib/coach/snapshot");
const { listMemory } = await import("@/lib/repo/coach");
const { autoSaveEligible, resolveWindow } = await import("@/lib/connect/context-policy");

let mf: Miniflare;
const U = "usr_ctx";
const TZ = "Asia/Jerusalem";
let key = "";
let tokenId = "";
const profile = { age: 30, height_cm: 170, sex: "female", activity_level: "light", dietary_prefs: null, allergies: null } as never;
const actor = { userId: U, tz: TZ, locale: "he" } as never;
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);

async function propose(body: Record<string, unknown>, tool = "propose_context") {
  const res = await handleTool(
    new Request(`https://app.test/api/connect/v1/tools/${tool}`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    tool
  );
  return { status: res.status, body: (await res.json()) as any };
}
const ctx = (id: string, extra: Record<string, unknown>) => ({ clientRequestId: `ctx-test-${id}`, type: "constraint", text: `context ${id}`, ...extra });
const memRow = (content: string) => db.prepare(`SELECT * FROM coach_memory WHERE user_id = ? AND content = ?`).bind(U, content).first<any>();

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const run = async (f: string) => {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  };
  // Apply up to 0014, write a memory the way the old code did, THEN apply 0015 (as in a real upgrade).
  for (const f of files.filter((f) => f < "0015")) await run(f);
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, 'ctx@test', 'x')`).bind(U).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), ?)`).bind(U, TZ).run();
  await db.prepare(`INSERT INTO coach_memory (id, user_id, kind, content, source, created_at) VALUES ('mem_legacy', ?, 'constraint', 'legacy: knee pain on stairs', 'assistant', '2026-10-01 08:00:00')`).bind(U).run();
  for (const f of files.filter((f) => f >= "0015")) await run(f);
  const tok = await createToken(db, U, "Instinct", ["propose:context", "propose:water", "read:proposals"], 30);
  if (!tok.ok) throw new Error("token");
  key = tok.token;
  tokenId = (await db.prepare(`SELECT id FROM assistant_tokens WHERE user_id = ?`).bind(U).first<{ id: string }>())!.id;
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("domain policy: saved directly", () => {
  for (const [i, d] of (["fitness", "nutrition", "sleep", "water"] as const).entries()) {
    it(`${i + 1}. ${d} only → saved directly, marked as from the assistant`, async () => {
      const r = await propose(ctx(d, { domains: [d] }));
      expect(r.status).toBe(201);
      expect(r.body.approvalRequired).toBe(false);
      expect(r.body.proposal.status).toBe("auto_saved");
      expect(r.body.proposal.saveMode).toBe("auto_policy");
      const m = await memRow(`context ${d}`);
      expect(m).toBeTruthy();
      expect(m.source).toBe("assistant");
      expect(m.approval).toBe("auto_policy"); // not 'user': nobody approved it
      expect(m.origin_token_id).toBe(tokenId);
      expect(m.proposal_id).toBe(r.body.proposal.proposalId);
      expect(JSON.parse(m.domains)).toEqual([d]);
      expect(m.received_at).toBeTruthy();
      // Default validity: 14 days from receipt.
      expect(new Date(m.expires_at).getTime() - new Date(m.starts_at).getTime()).toBe(14 * 86400_000);
    });
  }
  it("5. several allowed domains together → saved directly", async () => {
    const r = await propose(ctx("multi", { domains: ["fitness", "sleep", "nutrition"] }));
    expect(r.body.approvalRequired).toBe(false);
    expect(JSON.parse((await memRow("context multi")).domains)).toEqual(["fitness", "sleep", "nutrition"]);
  });
});

describe("everything else: approval path unchanged", () => {
  it("6. a domain outside the list → pending, nothing saved", async () => {
    const r = await propose(ctx("health", { domains: ["health"] }));
    expect(r.status).toBe(201);
    expect(r.body.approvalRequired).toBe(true);
    expect(r.body.proposal.status).toBe("pending");
    expect(await memRow("context health")).toBeNull();
  });
  it("7. allowed + not allowed → the WHOLE proposal waits", async () => {
    const r = await propose(ctx("mix", { domains: ["fitness", "work"] }));
    expect(r.body.approvalRequired).toBe(true);
    expect(await memRow("context mix")).toBeNull();
  });
  it("8. no domains → old approval path (and the exact old preview shape)", async () => {
    const r = await propose(ctx("nodomains", {}));
    expect(r.body.approvalRequired).toBe(true);
    expect(r.body.proposal.preview).toEqual({ type: "constraint", text: "context nodomains", date: null });
    expect(await memRow("context nodomains")).toBeNull();
  });
  it("8b. empty domains list → approval", async () => {
    expect((await propose(ctx("empty", { domains: [] }))).body.approvalRequired).toBe(true);
  });
  it("9. unknown value (also a near-miss like 'Fitness') → not auto-saved; domains are never inferred from text", async () => {
    expect((await propose(ctx("unknown", { domains: ["Fitness"] }))).body.approvalRequired).toBe(true);
    expect((await propose({ ...ctx("textonly", {}), text: "sleep and nutrition: travelling this week" })).body.approvalRequired).toBe(true);
    expect(autoSaveEligible({ domains: ["fitness", ""] })).toBe(false);
  });
  it("approving a pending structured context stores it as user-approved, with its window", async () => {
    const r = await propose(ctx("approve-me", { domains: ["work"], endsAt: day(5) }));
    const ok = await decideProposal(db, actor, r.body.proposal.proposalId, "approve");
    expect(ok.ok).toBe(true);
    const m = await memRow("context approve-me");
    expect(m.approval).toBe("user");
    expect(m.expires_at).toBe(r.body.proposal.preview.endsAt);
  });
});

describe("validity window", () => {
  it("endsAt not after startsAt → 422, nothing saved", async () => {
    const r = await propose(ctx("baddates", { domains: ["fitness"], startsAt: day(5), endsAt: day(2) }));
    expect(r.status).toBe(422);
    expect(r.body.error?.details?.reason ?? JSON.stringify(r.body)).toContain("INVALID_DATES");
    expect(await memRow("context baddates")).toBeNull();
  });
  it("a local date means the user's local day (Israel midnight), end date inclusive", () => {
    const w = resolveWindow({ startsAt: "2026-12-10", endsAt: "2026-12-12" }, new Date("2026-12-07T10:00:00Z"), TZ);
    expect(w.startsAt).toBe("2026-12-09T22:00:00.000Z");
    expect(w.endsAt).toBe("2026-12-12T22:00:00.000Z");
  });
  it("10. after expiry the context no longer affects the coach", async () => {
    await propose(ctx("expiring", { domains: ["fitness"], endsAt: day(2) }));
    const m = await memRow("context expiring");
    const before = await buildSnapshot(db, { userId: U, locale: "he", tz: TZ, profile }, new Date(Date.now() + 86400_000));
    const after = await buildSnapshot(db, { userId: U, locale: "he", tz: TZ, profile }, new Date(new Date(m.expires_at).getTime() + 1000));
    expect(before.memory.some((x) => x.content === "context expiring")).toBe(true);
    expect(after.memory.some((x) => x.content === "context expiring")).toBe(false);
  });
  it("11. a future start does not affect the coach before it begins", async () => {
    await propose(ctx("future", { domains: ["sleep"], startsAt: day(3) }));
    const m = await memRow("context future");
    const now = await buildSnapshot(db, { userId: U, locale: "he", tz: TZ, profile }, new Date());
    const later = await buildSnapshot(db, { userId: U, locale: "he", tz: TZ, profile }, new Date(new Date(m.starts_at).getTime() + 1000));
    expect(now.memory.some((x) => x.content === "context future")).toBe(false);
    expect(later.memory.some((x) => x.content === "context future")).toBe(true);
    // The settings list still shows it (with its start), so the user can see and remove it.
    expect((await listMemory(db, U)).some((x) => x.content === "context future")).toBe(true);
  });
});

describe("backward compatibility and other tools", () => {
  it("12. a memory written before 0015 is untouched and still used, with no expiry", async () => {
    const m = await db.prepare(`SELECT * FROM coach_memory WHERE id = 'mem_legacy'`).first<any>();
    expect(m.content).toBe("legacy: knee pain on stairs");
    expect(m.source).toBe("assistant");
    expect(m.approval).toBeNull();
    expect(m.starts_at).toBeNull();
    expect(m.expires_at).toBeNull();
    const far = await buildSnapshot(db, { userId: U, locale: "he", tz: TZ, profile }, new Date(Date.now() + 400 * 86400_000));
    expect(far.memory.some((x) => x.id === "mem_legacy")).toBe(true);
  });
  it("12b. an old-style request (no new fields) still waits and, approved, is stored exactly as before", async () => {
    const r = await propose({ clientRequestId: "ctx-test-oldstyle", type: "event", text: "old style event", date: day(1) });
    expect(r.body.approvalRequired).toBe(true);
    await decideProposal(db, actor, r.body.proposal.proposalId, "approve");
    const m = await memRow(`old style event (${day(1)})`);
    expect(m.kind).toBe("note");
    expect(m.approval).toBeNull();
    expect(m.expires_at).toBeNull();
  });
  it("13. water is the user's own report: saved at once as self_reported (2026-12-24), never as auto_policy", async () => {
    const r = await propose({ clientRequestId: "ctx-test-water1", ml: 250 }, "propose_water");
    expect(r.status).toBe(201);
    expect(r.body.approvalRequired).toBe(false);
    expect(r.body.proposal.status).toBe("auto_saved");
    expect(r.body.proposal.saveMode).toBe("self_reported");
  });
  it("14. the same clientRequestId again → the same record, no duplicate context; different content → 409", async () => {
    const body = ctx("idem", { domains: ["water"] });
    const a = await propose(body);
    const b = await propose(body);
    expect(b.status).toBe(200);
    expect(b.body.duplicateRequest).toBe(true);
    expect(b.body.proposal.proposalId).toBe(a.body.proposal.proposalId);
    const n = await db.prepare(`SELECT COUNT(*) AS n FROM coach_memory WHERE user_id = ? AND content = 'context idem'`).bind(U).first<{ n: number }>();
    expect(n?.n).toBe(1);
    expect((await propose({ ...body, text: "context idem changed" })).status).toBe(409);
  });
  it("auto-saved context reaches the coach's fact sheet, labelled as unconfirmed assistant context", async () => {
    const s = await buildSnapshot(db, { userId: U, locale: "he", tz: TZ, profile }, new Date());
    const sheet = factSheet(s);
    expect(sheet).toContain("Context reported by the user's assistant (not confirmed by the user, not a measurement)");
    expect(sheet).toMatch(/context nutrition \[nutrition\], until \d{4}-\d{2}-\d{2}/);
    expect(sheet).toContain("legacy: knee pain on stairs");
  });
});
