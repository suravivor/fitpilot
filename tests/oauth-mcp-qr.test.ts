// Item 4: connection phase 2 — QR for the one-click message, OAuth 2.1 (DCR + PKCE S256) and the MCP endpoint.
// Same connection layer: the OAuth key is an ordinary assistant key (channel 'oauth', minimal scopes, immediate revoke).
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
const vars: Record<string, string | undefined> = { CONNECT_ENABLED: "true" };
let viewerId: string | null = null;
vi.mock("@/lib/cf", () => ({
  getDb: () => db,
  getEnv: () => ({ DB: db, ...vars }),
  getVar: (n: string) => vars[n],
  runInBackground: async (p: Promise<unknown>) => {
    await p.catch(() => {});
  },
}));
vi.mock("@/lib/session", () => ({ getUserId: async () => viewerId }));
vi.mock("@/lib/viewer", async (orig) => ({
  ...((await orig()) as object),
  getViewer: async () => (viewerId ? { userId: viewerId, tz: "Asia/Jerusalem", locale: "he" } : null),
}));

const O = await import("@/lib/connect/oauth");
const { qrModules } = await import("@/components/connect/QrCode");
const { codeFromHash } = await import("@/components/connect/QrLanding");
const { safeNext } = await import("@/lib/safe-next");
const { listTokens, revokeToken } = await import("@/lib/connect/tokens");
const registerRoute = await import("@/app/api/oauth/register/route");
const tokenRoute = await import("@/app/api/oauth/token/route");
const authorizeRoute = await import("@/app/api/oauth/authorize/route");
const mcpRoute = await import("@/app/api/mcp/route");
const asMeta = await import("@/app/.well-known/oauth-authorization-server/[[...path]]/route");
const prMeta = await import("@/app/.well-known/oauth-protected-resource/[[...path]]/route");

let mf: Miniflare;
const ORIGIN = "https://app.test";
const REDIRECT = "https://assistant.example/oauth/callback";
let seq = 0;
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}
async function user() {
  const id = `usr_om_${++seq}`;
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')`).bind(id, `${id}@t`).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), 'Asia/Jerusalem')`).bind(id).run();
  return id;
}
const register = async (body: unknown, ip = "198.51.100.10") =>
  registerRoute.POST(new Request(`${ORIGIN}/api/oauth/register`, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body) }));
const decide = (uid: string | null, body: unknown, origin: string | null = ORIGIN) => {
  viewerId = uid;
  return authorizeRoute.POST(new Request(`${ORIGIN}/api/oauth/authorize`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) }));
};
const token = (form: Record<string, string>) =>
  tokenRoute.POST(new Request(`${ORIGIN}/api/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": "198.51.100.20" }, body: new URLSearchParams(form).toString() }));
const mcp = (key: string | null, body: unknown) =>
  mcpRoute.POST(new Request(`${ORIGIN}/api/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) }));

/** Full OAuth dance for one user → access token. */
async function connect(uid: string) {
  const c = (await (await register({ client_name: "Instinct", redirect_uris: [REDIRECT] })).json()) as any;
  const p = await pkce();
  const base = { client_id: c.client_id, redirect_uri: REDIRECT, code_challenge: p.challenge, code_challenge_method: "S256", response_type: "code", state: "st-123" };
  const res = await decide(uid, { decision: "approve", ...base });
  const redirect = new URL(((await res.json()) as any).redirect);
  const code = redirect.searchParams.get("code")!;
  const t = (await (await token({ grant_type: "authorization_code", code, code_verifier: p.verifier, client_id: c.client_id, redirect_uri: REDIRECT })).json()) as any;
  return { client: c, base, p, code, redirect, t };
}

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe("QR", () => {
  it("the QR carries only the short link with the code in the fragment, and the landing reads it back", () => {
    const m = qrModules("https://fitpilot.pages.dev/q#K7M4QX9P");
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(m.every((row) => row.length === m.length)).toBe(true);
    expect(codeFromHash("#K7M4QX9P")).toBe("K7M4-QX9P");
    expect(codeFromHash("#k7m4-qx9p")).toBe("K7M4-QX9P");
    expect(codeFromHash("#nope")).toBeNull();
    expect(codeFromHash("")).toBeNull();
  });
});

describe("OAuth 2.1", () => {
  it("metadata: S256 only, public clients only, code grant only; protected resource points at /api/mcp", async () => {
    const as = (await asMeta.GET(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`)).json()) as any;
    expect(as).toMatchObject({ issuer: ORIGIN, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], grant_types_supported: ["authorization_code"], registration_endpoint: `${ORIGIN}/api/oauth/register` });
    const pr = (await prMeta.GET(new Request(`${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`)).json()) as any;
    expect(pr).toMatchObject({ resource: `${ORIGIN}/api/mcp`, authorization_servers: [ORIGIN] });
  });

  it("registration: https (or localhost) redirect URIs only; no client secrets", async () => {
    expect((await register({ client_name: "x", redirect_uris: ["http://evil.example/cb"] })).status).toBe(400);
    expect((await register({ client_name: "x", redirect_uris: ["https://ok.example/cb#frag"] })).status).toBe(400);
    expect((await register({ client_name: "x", redirect_uris: [] })).status).toBe(400);
    expect((await register({ client_name: "x", redirect_uris: ["https://ok.example/cb"], token_endpoint_auth_method: "client_secret_basic" })).status).toBe(400);
    const ok = await register({ client_name: "<b>Instinct</b>", redirect_uris: ["https://ok.example/cb", "http://localhost:3000/cb"] });
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as any)).toMatchObject({ client_name: "bInstinct/b", token_endpoint_auth_method: "none" });
  });

  it("full flow → an ordinary assistant key: channel 'oauth', minimal scopes, named after the client; state returned", async () => {
    const uid = await user();
    const { redirect, t } = await connect(uid);
    expect(redirect.origin + redirect.pathname).toBe(REDIRECT);
    expect(redirect.searchParams.get("state")).toBe("st-123");
    expect(t).toMatchObject({ token_type: "Bearer" });
    expect(t.access_token).toMatch(/^fpc_/);
    expect(t.scope).not.toMatch(/propose:context|propose:edit/);
    const k = (await listTokens(db, uid))[0];
    expect(k).toMatchObject({ name: "Instinct", channel: "oauth" });
  });

  it("the code works once; wrong PKCE verifier or a different redirect is refused", async () => {
    const uid = await user();
    const c = (await (await register({ client_name: "Instinct", redirect_uris: [REDIRECT] })).json()) as any;
    const p = await pkce();
    const base = { client_id: c.client_id, redirect_uri: REDIRECT, code_challenge: p.challenge, code_challenge_method: "S256", response_type: "code", state: null };
    const code = () => decide(uid, { decision: "approve", ...base }).then(async (r) => new URL(((await r.json()) as any).redirect).searchParams.get("code")!);
    const c1 = await code();
    expect(((await (await token({ grant_type: "authorization_code", code: c1, code_verifier: b64url(crypto.getRandomValues(new Uint8Array(32))), client_id: c.client_id, redirect_uri: REDIRECT })).json()) as any).error).toBe("invalid_grant");
    const c2 = await code();
    expect((await token({ grant_type: "authorization_code", code: c2, code_verifier: p.verifier, client_id: c.client_id, redirect_uri: "https://assistant.example/other" })).status).toBe(400);
    const c3 = await code();
    expect((await token({ grant_type: "authorization_code", code: c3, code_verifier: p.verifier, client_id: c.client_id, redirect_uri: REDIRECT })).status).toBe(200);
    expect(((await (await token({ grant_type: "authorization_code", code: c3, code_verifier: p.verifier, client_id: c.client_id, redirect_uri: REDIRECT })).json()) as any).error).toBe("invalid_grant");
    expect(((await (await token({ grant_type: "client_credentials" })).json()) as any).error).toBe("unsupported_grant_type");
  });

  it("consent: only the signed-in user, from FitPilot's own page; deny returns access_denied; plain S256 is required", async () => {
    const uid = await user();
    const c = (await (await register({ client_name: "Instinct", redirect_uris: [REDIRECT] })).json()) as any;
    const p = await pkce();
    const base = { client_id: c.client_id, redirect_uri: REDIRECT, code_challenge: p.challenge, code_challenge_method: "S256", response_type: "code", state: "s" };
    expect((await decide(null, { decision: "approve", ...base })).status).toBe(401);
    expect((await decide(uid, { decision: "approve", ...base }, "https://evil.example")).status).toBe(403);
    const deny = new URL(((await (await decide(uid, { decision: "deny", ...base })).json()) as any).redirect);
    expect(deny.searchParams.get("error")).toBe("access_denied");
    expect(deny.searchParams.get("code")).toBeNull();
    const plain = new URL(((await (await decide(uid, { decision: "approve", ...base, code_challenge_method: "plain" })).json()) as any).redirect);
    expect(plain.searchParams.get("error")).toBe("invalid_request");
    // unknown redirect → never redirected (error page / 400)
    expect((await decide(uid, { decision: "approve", ...base, redirect_uri: "https://evil.example/cb" })).status).toBe(400);
    viewerId = null;
  });

  it("sign-in can return to the consent screen (only that path keeps its query)", () => {
    const q = new URLSearchParams({ client_id: "ocl_1", redirect_uri: REDIRECT, code_challenge: "a".repeat(43), state: "x" }).toString();
    expect(safeNext(`/oauth/authorize?${q}`)).toBe(`/oauth/authorize?${q}`);
    expect(safeNext("//evil.example/oauth/authorize?x=1")).toBe("/");
    expect(safeNext("/oauth/authorize?redirect_uri=https://evil.example")).toBe("/");
    expect(safeNext("/connect")).toBe("/connect");
  });
});

describe("MCP", () => {
  it("no key → 401 with WWW-Authenticate pointing at the resource metadata (this is how clients start OAuth)", async () => {
    const r = await mcp(null, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`);
  });

  it("initialize → tools/list (only this key's scopes) → tools/call read + propose through the same handler; revoke → 401", async () => {
    const uid = await user();
    const { t } = await connect(uid);
    const init = (await (await mcp(t.access_token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })).json()) as any;
    expect(init.result).toMatchObject({ protocolVersion: "2025-03-26", serverInfo: { name: "FitPilot" }, capabilities: { tools: {} } });
    expect((await mcp(t.access_token, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    const list = (await (await mcp(t.access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json()) as any;
    const names = list.result.tools.map((x: any) => x.name);
    expect(names).toEqual(expect.arrayContaining(["get_briefing", "get_today", "propose_meal", "propose_water", "get_photo_shares"]));
    expect(names).not.toContain("propose_context");
    expect(names).not.toContain("propose_edit_entry");
    expect(list.result.tools.find((x: any) => x.name === "propose_meal").inputSchema.type).toBe("object");
    const today = (await (await mcp(t.access_token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_today", arguments: {} } })).json()) as any;
    expect(today.result.isError).toBe(false);
    expect(JSON.parse(today.result.content[0].text)).toMatchObject({ ok: true, tool: "get_today" });
    const meal = (await (await mcp(t.access_token, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "propose_meal", arguments: { clientRequestId: "mcp-meal-0001", mealSlot: "lunch", items: [{ name: "סלט", grams: 150, origin: "reported", manual: { calories: 150, protein: 4, carbs: 12, fat: 9 } }] } } })).json()) as any;
    const body = JSON.parse(meal.result.content[0].text);
    expect(body).toMatchObject({ approvalRequired: true, proposal: { status: "pending" } });
    const denied = (await (await mcp(t.access_token, { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "propose_context", arguments: { clientRequestId: "mcp-ctx-00001", type: "constraint", text: "travel" } } })).json()) as any;
    expect(denied.result.isError).toBe(true);
    const audit = await db.prepare(`SELECT tool, kind, status FROM assistant_actions WHERE user_id = ? ORDER BY created_at`).bind(uid).all<any>();
    expect(audit.results!.map((a: any) => a.tool)).toEqual(expect.arrayContaining(["oauth_token", "get_today", "propose_meal"]));
    const k = (await listTokens(db, uid))[0];
    await revokeToken(db, uid, k.id);
    expect((await mcp(t.access_token, { jsonrpc: "2.0", id: 6, method: "tools/list" })).status).toBe(401);
  });

  it("an existing FitPilot key (one-click or manual) also works on MCP; bad JSON-RPC is rejected", async () => {
    const uid = await user();
    const { createToken } = await import("@/lib/connect/tokens");
    const k = await createToken(db, uid, "ידני", ["read:coach"], 30);
    if (!k.ok) throw new Error("token");
    const list = (await (await mcp(k.token, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json()) as any;
    expect(list.result.tools.map((x: any) => x.name)).toContain("get_briefing");
    expect(list.result.tools.map((x: any) => x.name)).not.toContain("get_today");
    expect((await mcp(k.token, { id: 1, method: "tools/list" })).status).toBe(400);
    expect(((await (await mcp(k.token, { jsonrpc: "2.0", id: 2, method: "resources/list" })).json()) as any).error.code).toBe(-32601);
    expect(((await (await mcp(k.token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "nope" } })).json()) as any).error.code).toBe(-32602);
  });
});
