#!/usr/bin/env node
// FitPilot — Workers Free checks against a REAL Cloudflare Preview deployment.
//
// Local runs (wrangler pages dev) do NOT enforce CPU limits, so they prove
// nothing about the Free plan. Run this against a Preview URL while
// `wrangler pages deployment tail` is open in another terminal, and look
// for outcome "exceededCpu" / Error 1102 there and in the dashboard metrics.
//
// Usage:
//   node scripts/preview-check.mjs https://<hash>.<project>.pages.dev [--rounds 20] [--cron-secret <secret>]
//
// It creates two throwaway accounts (preview-check-*@example.invalid) with
// a little data. It deletes nothing. Requires Node 18+.

const args = process.argv.slice(2);
const BASE = (args.find((a) => a.startsWith("http")) || "").replace(/\/$/, "");
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const ROUNDS = Number(opt("--rounds", "20"));
const CRON_SECRET = opt("--cron-secret", process.env.CRON_SECRET || "");
if (!BASE) {
  console.error("Usage: node scripts/preview-check.mjs <preview-url> [--rounds 20] [--cron-secret <secret>]");
  process.exit(2);
}
if (/^https:\/\/(www\.)?[^.]+\.pages\.dev$/.test(BASE) && !process.env.ALLOW_PRODUCTION) {
  console.error("This looks like the production URL. Use the Preview URL (https://<hash>.<project>.pages.dev) or set ALLOW_PRODUCTION=1.");
  process.exit(2);
}

let failures = 0;
const results = [];
const pass = (msg) => console.log("PASS", msg);
const fail = (msg) => {
  failures++;
  console.log("FAIL", msg);
};

// Minimal cookie jar per client.
function client() {
  const jar = new Map();
  return async function req(path, init = {}) {
    const headers = new Headers(init.headers || {});
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const t0 = performance.now();
    const res = await fetch(BASE + path, { ...init, headers, redirect: "manual" });
    const ms = performance.now() - t0;
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const k = pair.slice(0, i).trim();
      const v = pair.slice(i + 1).trim();
      if (v === "" || /max-age=0/i.test(c)) jar.delete(k);
      else jar.set(k, v);
    }
    const body = await res.text();
    return { status: res.status, body, ms, json: () => JSON.parse(body) };
  };
}

const isResourceError = (r) => r.status >= 500 && /1102|exceeded resource limits|exceeded cpu/i.test(r.body);
const jsonInit = (method, data) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(data) });

async function signIn(req, email, password) {
  const csrf = (await req("/api/auth/csrf")).json().csrfToken;
  const form = new URLSearchParams({ csrfToken: csrf, email, password, callbackUrl: BASE + "/" });
  const r = await req("/api/auth/callback/credentials", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form });
  const session = (await req("/api/auth/session")).json();
  return { ok: !!session?.user?.id, r };
}

const stamp = Date.now();
const PW = "preview-check-" + stamp;

async function main() {
  console.log(`Target: ${BASE}  rounds: ${ROUNDS}\n`);

  // 1. Signup (PBKDF2 hash) and sign-in (PBKDF2 verify) — the CPU-heaviest auth paths.
  const a = client();
  const email = `preview-check-${stamp}@example.invalid`;
  const su = await a("/api/signup", jsonInit("POST", { email, password: PW }));
  if (su.status === 503 && su.body.includes("SERVER_NOT_CONFIGURED")) return fail("signup: PASSWORD_PEPPER secret is not set for this environment");
  su.status === 200 ? pass(`signup → 200 (${su.ms.toFixed(0)} ms wall)`) : fail(`signup → ${su.status} ${su.body.slice(0, 200)}`);
  const si = await signIn(a, email, PW);
  si.ok ? pass("sign-in with the correct password") : fail("sign-in with the correct password");
  if (!si.ok) return;

  await a("/api/onboarding", jsonInit("POST", { goalType: "weight_loss", currentWeightKg: 80, heightCm: 175, age: 35, trainingDaysPerWeek: 3, activityLevel: "moderate" }));
  for (let d = 0; d < 7; d++) {
    const date = new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10);
    await a("/api/meals", jsonInit("POST", { clientRequestId: `pc-${stamp}-${d}`, date, mealSlot: "lunch", items: [{ foodId: "gf_chicken_breast_cooked", name: "chicken", grams: 150 }, { foodId: "gf_rice_white_cooked", name: "rice", grams: 200 }] }));
    await a("/api/weight", jsonInit("POST", { valueKg: 80 - d * 0.1, measuredAt: date }));
  }

  // 2. Repeat every page and main API route; any 1102 / 5xx is a failure.
  const routes = [
    ["GET", "/"], ["GET", "/nutrition"], ["GET", "/workout"], ["GET", "/progress"], ["GET", "/coach"], ["GET", "/settings"], ["GET", "/log"],
    ["GET", "/api/meals"], ["GET", "/api/foods?q=" + encodeURIComponent("עוף")], ["GET", "/api/coach/today"], ["GET", "/api/coach/checkin"],
    ["GET", "/api/workouts/prefill"], ["GET", "/api/weight"],
    ["POST", "/api/meals", () => ({ clientRequestId: `pc-${stamp}-${Math.random()}`, items: [{ foodId: "gf_banana", name: "banana", grams: 120 }] })],
  ];
  for (const [method, path, body] of routes) {
    const times = [];
    let bad = null;
    for (let i = 0; i < ROUNDS; i++) {
      const r = await a(path, body ? jsonInit(method, body()) : { method });
      times.push(r.ms);
      if (isResourceError(r) || r.status >= 500) bad = r;
    }
    times.sort((x, y) => x - y);
    const p50 = times[Math.floor(times.length / 2)], p95 = times[Math.floor(times.length * 0.95) - 1] ?? times.at(-1);
    results.push({ route: `${method} ${path}`, p50, p95 });
    bad ? fail(`${method} ${path} → ${bad.status} ${isResourceError(bad) ? "(RESOURCE LIMIT / 1102)" : ""}`) : pass(`${method} ${path} ×${ROUNDS}  wall p50 ${p50.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms`);
  }

  // 3. AI paths (few rounds: they spend the daily Workers AI allowance).
  for (const [path, data] of [["/api/coach/chat", { message: "כמה חלבון נשאר לי היום?" }], ["/api/meal-text", { text: "2 ביצים, פיתה וכף טחינה" }]]) {
    const r = await a(path, jsonInit("POST", data));
    r.status < 500 ? pass(`${path} → ${r.status} (${r.ms.toFixed(0)} ms wall)`) : fail(`${path} → ${r.status} ${isResourceError(r) ? "(RESOURCE LIMIT / 1102)" : ""}`);
  }

  // 4. Rate limit: 5 wrong passwords lock the account, even the right one is refused.
  const b = client();
  const email2 = `preview-check-lock-${stamp}@example.invalid`;
  await b("/api/signup", jsonInit("POST", { email: email2, password: PW }));
  for (let i = 0; i < 5; i++) await signIn(b, email2, "wrong-" + i);
  const locked = await signIn(b, email2, PW);
  !locked.ok ? pass("rate limit: after 5 failures the correct password is refused") : fail("rate limit did NOT engage — is migration 0007 applied to this environment's D1?");

  // 5. Coach tick (one user per request, D1 query count under the 50 limit).
  if (CRON_SECRET) {
    let after = "", pages = 0, maxQ = 0;
    for (; pages < 45; pages++) {
      const r = await a(`/api/internal/coach-tick?after=${encodeURIComponent(after)}`, { method: "POST", headers: { "x-cron-secret": CRON_SECRET } });
      if (r.status !== 200) {
        fail(`coach-tick → ${r.status} ${isResourceError(r) ? "(RESOURCE LIMIT / 1102)" : r.body.slice(0, 120)}`);
        break;
      }
      const d = r.json();
      maxQ = Math.max(maxQ, d.d1Queries || 0);
      if (!d.next) break;
      after = d.next;
    }
    maxQ <= 40 ? pass(`coach-tick: ${pages + 1} requests, max ${maxQ} D1 queries per request (limit 50)`) : fail(`coach-tick: ${maxQ} D1 queries in one request (limit 50)`);
  } else {
    console.log("SKIP coach-tick (pass --cron-secret to test it)");
  }

  console.log("\nWall time includes network and D1 wait, so it is NOT CPU time.");
  console.log("Real CPU: check `wrangler pages deployment tail` (outcome) and the dashboard metrics. See docs/FREE_PLAN.md.");
}

main()
  .catch((e) => fail("script error: " + (e?.stack || e)))
  .finally(() => {
    console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
    process.exit(failures ? 1 : 0);
  });
