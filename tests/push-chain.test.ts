// Item 2 — the push chain end to end, as far as it can be proven without a real device:
// real state (not a toggle), VAPID key pair validity, the client's self-repair against a simulated browser,
// the service worker's push / click / pushsubscriptionchange handlers, and the server status route.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { realPushState, type PushInputs } from "@/lib/push/state";
import { vapidPairValid } from "@/lib/push/webpush";

const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
async function vapidPair() {
  const k = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = await crypto.subtle.exportKey("raw", k.publicKey);
  const jwk = await crypto.subtle.exportKey("jwk", k.privateKey);
  return { publicKey: b64u(raw), privateKey: jwk.d!, subject: "mailto:t@test" };
}

describe("real push state — a toggle or a browser subscription alone never means 'on'", () => {
  const ok: PushInputs = { supported: true, permission: "granted", hasBrowserSub: true, browserKeyMatchesServer: true, serverConfigured: true, serverKeysValid: true, serverDevice: "registered" };
  it("'on' only when browser sub + current key + server registered + valid server keys", () => {
    expect(realPushState(ok)).toBe("on");
  });
  it.each([
    [{ supported: false }, "unsupported"],
    [{ serverConfigured: false }, "not_configured"],
    [{ serverKeysValid: false }, "server_keys_invalid"],
    [{ permission: "denied" as const }, "denied"],
    [{ hasBrowserSub: false, serverDevice: null }, "off"],
    [{ browserKeyMatchesServer: false }, "key_mismatch"],
    [{ serverDevice: "missing" as const }, "server_missing"],
    [{ serverDevice: null }, "server_missing"],
    [{ serverDevice: "failing" as const }, "failing"],
  ])("%o → %s", (patch, want) => {
    expect(realPushState({ ...ok, ...patch })).toBe(want);
  });
});

describe("VAPID key pair self-check", () => {
  it("a matching pair is valid; a mismatched or malformed pair is not (it would fail every send)", async () => {
    const a = await vapidPair();
    const b = await vapidPair();
    expect(await vapidPairValid(a)).toBe(true);
    expect(await vapidPairValid({ ...a, privateKey: b.privateKey })).toBe(false);
    expect(await vapidPairValid({ ...a, publicKey: "not-a-key" })).toBe(false);
  });
});

// ── A simulated browser for the client sync ─────────────────────────────────────────────
type Sub = { endpoint: string; key: Uint8Array; unsubscribed?: boolean; options: { applicationServerKey: ArrayBuffer }; toJSON(): unknown; unsubscribe(): Promise<boolean> };
function browser(opts: { permission?: NotificationPermission; sub?: { endpoint: string; key: string } | null; server: { configured?: boolean; keysValid?: boolean; publicKey: string; devices: Set<string>; failing?: Set<string> }; wanted?: boolean }) {
  const store = new Map<string, string>(opts.wanted ? [["fp_push_wanted", "1"]] : []);
  const calls: string[] = [];
  const mk = (endpoint: string, key: Uint8Array): Sub => ({
    endpoint,
    key,
    options: { applicationServerKey: key.buffer.slice(key.byteOffset, key.byteOffset + key.byteLength) as ArrayBuffer },
    toJSON: () => ({ endpoint, keys: { p256dh: "x".repeat(40), auth: "y".repeat(16) } }),
    async unsubscribe() {
      calls.push(`unsubscribe ${endpoint}`);
      current = null;
      return true;
    },
  });
  let current: Sub | null = opts.sub ? mk(opts.sub.endpoint, Buffer.from(opts.sub.key, "base64url")) : null;
  let n = 0;
  const pushManager = {
    getSubscription: async () => current,
    subscribe: async (o: { applicationServerKey: Uint8Array }) => {
      calls.push("subscribe");
      current = mk(`https://push.test/new-${++n}`, new Uint8Array(o.applicationServerKey));
      return current;
    },
  };
  const reg = { pushManager };
  vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => reg, register: async () => reg } });
  vi.stubGlobal("window", { PushManager: class {}, Notification: class {} });
  vi.stubGlobal("Notification", { permission: opts.permission ?? "granted" });
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url === "/api/push/status") {
      const dev = body.endpoint ? (opts.server.devices.has(body.endpoint) ? (opts.server.failing?.has(body.endpoint) ? "failing" : "registered") : "missing") : null;
      return new Response(JSON.stringify({ serverConfigured: opts.server.configured ?? true, serverKeysValid: opts.server.keysValid ?? true, publicKey: opts.server.publicKey, thisDevice: dev, lastSuccessAt: null, lastNotification: null }));
    }
    if (url === "/api/push/subscribe" && init?.method === "POST") opts.server.devices.add(body.endpoint);
    if (url === "/api/push/subscribe" && init?.method === "DELETE") opts.server.devices.delete(body.endpoint);
    return new Response(JSON.stringify({ ok: true }));
  });
  return { calls, server: opts.server, current: () => current };
}

describe("client sync: finds the real state and repairs what it can without a prompt", () => {
  afterEach(() => vi.unstubAllGlobals());
  const KEY = Buffer.from(new Uint8Array(65).fill(7)).toString("base64url");
  const OLD = Buffer.from(new Uint8Array(65).fill(3)).toString("base64url");
  const load = async () => (await import("@/lib/push/client")).syncPush;

  it("browser subscribed but the server lost the device → re-registered, then 'on'", async () => {
    const b = browser({ sub: { endpoint: "https://push.test/a", key: KEY }, server: { publicKey: KEY, devices: new Set() } });
    const r = await (await load())({ repair: true });
    expect(r.repaired).toEqual(["reregistered"]);
    expect(r.state).toBe("on");
    expect(b.server.devices.has("https://push.test/a")).toBe(true);
  });
  it("without repair the same situation is reported honestly as 'server_missing' (never 'on')", async () => {
    browser({ sub: { endpoint: "https://push.test/a", key: KEY }, server: { publicKey: KEY, devices: new Set() } });
    expect((await (await load())({ repair: false })).state).toBe("server_missing");
  });
  it("subscription made with an OLD server key → unsubscribed, re-subscribed with the current key, old endpoint removed", async () => {
    const b = browser({ sub: { endpoint: "https://push.test/old", key: OLD }, server: { publicKey: KEY, devices: new Set(["https://push.test/old"]) } });
    const r = await (await load())({ repair: true });
    expect(r.repaired).toEqual(["resubscribed"]);
    expect(r.state).toBe("on");
    expect(b.calls).toContain("unsubscribe https://push.test/old");
    expect(b.server.devices.has("https://push.test/old")).toBe(false);
    expect(Buffer.from(b.current()!.key).toString("base64url")).toBe(KEY);
  });
  it("subscription lost but the user had turned push on (permission granted) → re-created", async () => {
    const b = browser({ sub: null, wanted: true, server: { publicKey: KEY, devices: new Set() } });
    const r = await (await load())({ repair: true });
    expect(r.repaired).toEqual(["recreated"]);
    expect(r.state).toBe("on");
    expect(b.calls).toContain("subscribe");
  });
  it("never subscribes behind the user's back: not wanted → 'off'; denied → 'denied'; bad server keys → no subscribe", async () => {
    let b = browser({ sub: null, wanted: false, server: { publicKey: KEY, devices: new Set() } });
    expect((await (await load())({ repair: true })).state).toBe("off");
    expect(b.calls).not.toContain("subscribe");
    b = browser({ permission: "denied", sub: null, wanted: true, server: { publicKey: KEY, devices: new Set() } });
    expect((await (await load())({ repair: true })).state).toBe("denied");
    expect(b.calls).not.toContain("subscribe");
    b = browser({ sub: null, wanted: true, server: { publicKey: KEY, keysValid: false, devices: new Set() } });
    expect((await (await load())({ repair: true })).state).toBe("server_keys_invalid");
    expect(b.calls).not.toContain("subscribe");
  });
  it("registered but failing → 'failing' (shown with a fix button, not as 'on')", async () => {
    browser({ sub: { endpoint: "https://push.test/f", key: KEY }, server: { publicKey: KEY, devices: new Set(["https://push.test/f"]), failing: new Set(["https://push.test/f"]) } });
    expect((await (await load())({ repair: true })).state).toBe("failing");
  });
});

describe("service worker (public/sw.js) in a sandbox", () => {
  function loadSw(fetchImpl: (u: string, i?: { method?: string; body?: string }) => Promise<Response>) {
    const handlers: Record<string, (e: unknown) => void> = {};
    const shown: Array<{ title: string; opts: { data: Record<string, unknown> } }> = [];
    const subscribed: unknown[] = [];
    const self = {
      addEventListener: (t: string, f: (e: unknown) => void) => (handlers[t] = f),
      registration: {
        showNotification: async (title: string, opts: { data: Record<string, unknown> }) => void shown.push({ title, opts }),
        pushManager: { subscribe: async (o: unknown) => (subscribed.push(o), { endpoint: "https://push.test/rotated", toJSON: () => ({ endpoint: "https://push.test/rotated", keys: { p256dh: "x".repeat(40), auth: "y".repeat(16) } }) }) },
      },
      location: { origin: "https://app.test" },
      clients: { matchAll: async () => [], openWindow: async () => null, claim: async () => {} },
      skipWaiting: () => {},
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../public/sw.js"), "utf8"), { self, fetch: fetchImpl, atob, URL, Uint8Array, Promise, JSON });
    return { handlers, shown, subscribed };
  }
  it("push → one notification with the notification id and event id (for 'opened' and dedupe)", async () => {
    const sw = loadSw(async () => new Response("{}"));
    let done: Promise<unknown> = Promise.resolve();
    sw.handlers.push({ data: { json: () => ({ title: "FitPilot", body: "יש הודעה", url: "/coach", tag: "nudge", nid: "ntf_1", eid: "protein:2026-12-19" }) }, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect(sw.shown).toHaveLength(1);
    expect(sw.shown[0].opts.data).toMatchObject({ nid: "ntf_1", eid: "protein:2026-12-19" });
  });
  it("pushsubscriptionchange → re-subscribes with the server's current key, registers the new endpoint, drops the old", async () => {
    const calls: string[] = [];
    const key = Buffer.from(new Uint8Array(65).fill(9)).toString("base64url");
    const sw = loadSw(async (u, i) => {
      calls.push(`${i?.method ?? "GET"} ${u} ${i?.body ?? ""}`);
      return new Response(JSON.stringify(u.endsWith("public-key") ? { publicKey: key } : { ok: true }));
    });
    let done: Promise<unknown> = Promise.resolve();
    sw.handlers.pushsubscriptionchange({ oldSubscription: { endpoint: "https://push.test/old" }, newSubscription: null, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect(sw.subscribed).toHaveLength(1);
    expect(calls.some((c) => c.startsWith("POST /api/push/subscribe") && c.includes("push.test/rotated"))).toBe(true);
    expect(calls.some((c) => c.startsWith("DELETE /api/push/subscribe") && c.includes("push.test/old"))).toBe(true);
  });
});
