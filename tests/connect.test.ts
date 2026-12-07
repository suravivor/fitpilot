import { describe, expect, it } from "vitest";
import { canonicalJson, newAssistantToken, sha256Hex, timingSafeEqualHex } from "@/lib/connect/crypto";
import { verifyProbe, bearerFrom } from "@/lib/connect/probe";
import { assistantKeyFrom } from "@/lib/connect/auth";
import { connectEnabled } from "@/lib/connect/config";
import { ALL_SCOPES, parseScopes, SCOPE_LABELS } from "@/lib/connect/scopes";
import { ALL_READ_TOOLS, PROPOSE_TOOLS } from "@/lib/connect/registry";
import { proposalSchemas } from "@/lib/connect/proposals";
import { proposalPushPayload } from "@/lib/connect/notify";
import { openApiDocument } from "@/lib/connect/openapi";

const FUTURE = new Date(Date.now() + 7 * 86400_000).toISOString();
const PAST = new Date(Date.now() - 1000).toISOString();

describe("crypto", () => {
  it("creates fpc_ keys with 256 random bits", () => {
    const a = newAssistantToken();
    const b = newAssistantToken();
    expect(a.token).toMatch(/^fpc_[A-Za-z0-9_-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.prefix).toBe(a.token.slice(0, 10));
  });
  it("hashes with SHA-256 (known vector)", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("canonical JSON ignores key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [1, { y: 1, x: 2 }] } })).toBe(canonicalJson({ a: { c: [1, { x: 2, y: 1 }], d: 2 }, b: 1 }));
  });
  it("compares hashes in constant time", () => {
    expect(timingSafeEqualHex("ab12", "ab12")).toBe(true);
    expect(timingSafeEqualHex("ab12", "ab13")).toBe(false);
    expect(timingSafeEqualHex("ab12", "ab1")).toBe(false);
  });
});

describe("Bearer probe (no DB, no personal data)", async () => {
  const token = "probe_" + "x".repeat(40);
  const sha = await sha256Hex(token);
  it("accepts the right token in Authorization: Bearer", async () => {
    expect(await verifyProbe(`Bearer ${token}`, sha, FUTURE)).toEqual({ ok: true, expiresAt: new Date(FUTURE).toISOString() });
  });
  it("rejects a wrong token", async () => {
    expect((await verifyProbe(`Bearer ${token}x`, sha, FUTURE)).ok).toBe(false);
  });
  it("rejects a missing header or another scheme", async () => {
    expect((await verifyProbe(null, sha, FUTURE)).ok).toBe(false);
    expect((await verifyProbe(`Basic ${token}`, sha, FUTURE)).ok).toBe(false);
    expect((await verifyProbe(token, sha, FUTURE)).ok).toBe(false);
  });
  it("rejects after expiry", async () => {
    expect((await verifyProbe(`Bearer ${token}`, sha, PAST)).ok).toBe(false);
  });
  it("is disabled when not configured", async () => {
    expect((await verifyProbe(`Bearer ${token}`, undefined, FUTURE)).ok).toBe(false);
    expect((await verifyProbe(`Bearer ${token}`, sha, undefined)).ok).toBe(false);
    expect((await verifyProbe(`Bearer ${token}`, "not-a-hash", FUTURE)).ok).toBe(false);
    expect((await verifyProbe(`Bearer ${token}`, sha, "not-a-date")).ok).toBe(false);
  });
  it("only reads the header (a token elsewhere is never parsed)", () => {
    expect(bearerFrom(undefined)).toBeNull();
    expect(bearerFrom("Bearer short")).toBeNull();
  });
});

describe("assistant key parsing", () => {
  const { token } = newAssistantToken();
  it("accepts only Authorization: Bearer fpc_…", () => {
    expect(assistantKeyFrom(`Bearer ${token}`)).toBe(token);
    expect(assistantKeyFrom(token)).toBeNull();
    expect(assistantKeyFrom(`bearer ${token}`)).toBeNull();
    expect(assistantKeyFrom(`Bearer ${token}extra`)).toBeNull();
    expect(assistantKeyFrom(`Bearer probe_${"x".repeat(40)}`)).toBeNull();
    expect(assistantKeyFrom(null)).toBeNull();
  });
});

describe("Connect is off by default", () => {
  it("is enabled only by the exact string 'true'", () => {
    expect(connectEnabled(undefined)).toBe(false);
    expect(connectEnabled("")).toBe(false);
    expect(connectEnabled("1")).toBe(false);
    expect(connectEnabled("TRUE")).toBe(false);
    expect(connectEnabled("true")).toBe(true);
  });
});

describe("scopes and tools: no destructive capabilities", () => {
  // PRD v1.2: edits of existing entries are allowed ONLY as approved proposals (propose:edit);
  // still no scope for deletion, dates, targets, plans, profile writes or permissions.
  it("has no scope for delete, dates, targets, plans, profile writes or permissions", () => {
    for (const s of ALL_SCOPES) expect(s).toMatch(/^(read|propose|report):/);
    expect(ALL_SCOPES.filter((s) => s.startsWith("propose:")).sort()).toEqual(["propose:context", "propose:edit", "propose:meal", "propose:water", "propose:weight", "propose:workout"]);
    expect(ALL_SCOPES.filter((s) => s.startsWith("report:"))).toEqual(["report:delivery"]);
    for (const s of ALL_SCOPES.filter((x) => !x.startsWith("read:"))) expect(s).not.toMatch(/delete|remove|date|target|plan|profile|setting|scope|token/);
    expect(Object.keys(SCOPE_LABELS).sort()).toEqual([...ALL_SCOPES].sort());
  });
  it("every tool requires a known scope and read tools use GET", () => {
    for (const t of ALL_READ_TOOLS) {
      expect(ALL_SCOPES).toContain(t.scope);
      expect(t.scope.startsWith("read:")).toBe(true);
      expect(t.method).toBe("GET");
    }
    for (const t of PROPOSE_TOOLS) {
      expect(t.scope.startsWith("propose:")).toBe(true);
      expect(t.method).toBe("POST");
    }
  });
  it("every data write path is a proposal (PRD v1.2); nothing deletes, revokes or changes targets/plans", () => {
    expect(PROPOSE_TOOLS.map((t) => t.name).sort()).toEqual([
      "propose_context", "propose_edit_entry", "propose_fix_amount", "propose_meal", "propose_move_entry", "propose_water", "propose_weight", "propose_workout",
    ]);
    for (const n of ALL_READ_TOOLS.map((t) => t.name)) expect(n).toMatch(/^(get_|suggest_|search_|lookup_)/);
    for (const n of PROPOSE_TOOLS.map((t) => t.name)) expect(n).not.toMatch(/delete|remove|undo|revoke|set_|target|plan|scope/);
  });
  it("covers the read tools from the design", () => {
    const names = ALL_READ_TOOLS.map((t) => t.name);
    for (const n of ["get_today", "get_meals", "get_targets", "get_weight_trend", "get_measurements", "get_training_plan", "get_workout_history", "get_exercise_history", "get_habits", "get_weekly_summary", "get_coach_inbox", "suggest_meals", "search_foods", "lookup_barcode", "get_proposals", "get_profile", "get_briefing", "get_workout_session", "get_training_week", "get_nutrition_review"])
      expect(names).toContain(n);
  });
  it("parses stored scopes defensively", () => {
    expect(parseScopes('["read:today","admin:all","propose:meal"]')).toEqual(["read:today", "propose:meal"]);
    expect(parseScopes("not json")).toEqual([]);
  });
});

describe("proposal validation", () => {
  const cr = "req-12345678";
  it("meal: database items need a foodId, other origins need values", () => {
    expect(proposalSchemas.meal.safeParse({ clientRequestId: cr, items: [{ name: "חזה עוף", grams: 150, origin: "database", foodId: "gf_chicken" }] }).success).toBe(true);
    expect(proposalSchemas.meal.safeParse({ clientRequestId: cr, items: [{ name: "חזה עוף", grams: 150, origin: "database" }] }).success).toBe(false);
    expect(proposalSchemas.meal.safeParse({ clientRequestId: cr, items: [{ name: "פיצה", grams: 220, origin: "photo_estimate" }] }).success).toBe(false);
    expect(
      proposalSchemas.meal.safeParse({ clientRequestId: cr, items: [{ name: "פיצה", grams: 220, origin: "photo_estimate", confidence: "LOW", manual: { calories: 600, protein: 25, carbs: 70, fat: 22 } }] }).success
    ).toBe(true);
  });
  it("meal: unknown origin is rejected", () => {
    expect(proposalSchemas.meal.safeParse({ clientRequestId: cr, items: [{ name: "x", grams: 10, origin: "guess", manual: { calories: 1, protein: 0, carbs: 0, fat: 0 } }] }).success).toBe(false);
  });
  it("water, weight and workout bounds", () => {
    expect(proposalSchemas.water.safeParse({ clientRequestId: cr, ml: 250 }).success).toBe(true);
    expect(proposalSchemas.water.safeParse({ clientRequestId: cr, ml: 5000 }).success).toBe(false);
    expect(proposalSchemas.weight.safeParse({ clientRequestId: cr, kg: 78.4 }).success).toBe(true);
    expect(proposalSchemas.weight.safeParse({ clientRequestId: cr, kg: 10 }).success).toBe(false);
    expect(proposalSchemas.workout.safeParse({ clientRequestId: cr, sets: [{ exerciseName: "סקוואט", setNumber: 1, reps: 8, weightKg: 60 }] }).success).toBe(true);
    expect(proposalSchemas.workout.safeParse({ clientRequestId: cr, sets: [] }).success).toBe(false);
  });
  it("requires a clientRequestId of 8–64 characters", () => {
    expect(proposalSchemas.water.safeParse({ clientRequestId: "short", ml: 250 }).success).toBe(false);
    expect(proposalSchemas.water.safeParse({ ml: 250 }).success).toBe(false);
  });
});

describe("proposal push is generic", () => {
  it("contains no food, numbers or personal details", () => {
    const p = proposalPushPayload("prp_abc123");
    expect(p.body).toBe("יש לך הצעת רישום חדשה ב-FitPilot");
    expect(p.title).toBe("FitPilot");
    expect(`${p.title} ${p.body}`).not.toMatch(/\d/);
    expect(p.url).toBe("/connect/approvals/prp_abc123");
  });
});

describe("OpenAPI document", () => {
  it("documents every tool with its scope and Bearer auth, and no secrets", () => {
    const doc = openApiDocument("https://fitpilot.pages.dev");
    const paths = Object.keys(doc.paths);
    for (const t of [...ALL_READ_TOOLS, ...PROPOSE_TOOLS]) {
      const p = doc.paths[`/api/connect/v1/tools/${t.name}`] as Record<string, Record<string, unknown>>;
      expect(p).toBeTruthy();
      expect(p[t.method.toLowerCase()]["x-required-scope"]).toBe(t.scope);
    }
    expect(paths).toContain("/api/connect/v1/probe");
    expect(JSON.stringify(doc)).not.toMatch(/fpc_[A-Za-z0-9_-]{20,}|CONNECT_PROBE_SHA256|PASSWORD_PEPPER|AUTH_SECRET/);
  });
});
