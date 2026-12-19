#!/usr/bin/env node
// FitPilot — the ONE post-release check. Read-only: HTTP requests without a session + one SELECT on d1_migrations.
//
//   node scripts/post-release-check.mjs --build=<new stamp> [--old=<previous stamp>] [--url=<base>] [--rounds=9] [--wait=20] [--no-db]
//
// Every response carries x-fitpilot-build (next.config headers), so each check knows WHICH build answered it:
//   • answered by the new build and wrong  → a real failure: reported at once, no retry
//   • answered by another build (or none)  → the edge has not switched yet: retried, up to rounds × wait seconds
// The installer runs it twice: first on the deployment's own URL (exactly this build), then on the public address.
// Checks: health (ready, build, push, connect, probe off), /welcome, Connect 401 without a key, OpenAPI briefing +
// version, iPhone barcode decoder, service worker "opened", push/opened + recommendations 401 without a session,
// Google sign-up start, landing + /signup "המשך עם Google", migrations 0009–0013 applied.
import { spawnSync } from "node:child_process";
/** The JSON array in wrangler's output, ignoring any warning text before or after it (warnings contain "[" and "]"). */
function jsonOut(out) {
  const s = String(out ?? "");
  const re = /\[\s*\{/g;
  for (let m; (m = re.exec(s)); ) {
    // Scan to the matching "]" (string-aware), then parse exactly that slice.
    let depth = 0, inStr = false, esc = false;
    for (let i = m.index; i < s.length; i++) {
      const c = s[i];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") { depth--; if (depth === 0) { try { return JSON.parse(s.slice(m.index, i + 1)); } catch { break; } } }
    }
  }
  throw new Error("no JSON in wrangler output");
}

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d ?? ""}`).split("=").slice(1).join("=");
const APP_URL = (arg("url") || process.env.FITPILOT_SETUP_URL || "https://fitpilot.pages.dev").replace(/\/$/, "");
const BUILD = arg("build");
const OLD = arg("old", "0ed73af+release-202612061216");
const ROUNDS = Math.max(1, Number(arg("rounds", "9")) || 9);
const WAIT = Math.max(1, Number(arg("wait", "20")) || 20);
const NO_DB = process.argv.includes("--no-db");
const isWin = process.platform === "win32";
let problems = 0;
const check = (cond, label) => (cond ? console.log(`  ✔ ${label}`) : (problems++, console.log(`  ✖ ${label}`)));

if (!BUILD) {
  console.error("Usage: node scripts/post-release-check.mjs --build=<new build stamp>");
  process.exit(2);
}

const req = async (path, init = {}) => {
  try {
    return await fetch(`${APP_URL}${path}${path.includes("?") ? "&" : "?"}_fpcheck=${Date.now()}`, { cache: "no-store", redirect: "manual", ...init });
  } catch {
    return null;
  }
};
const servedBy = (r) => r?.headers?.get("x-fitpilot-build") ?? null;

/** One pass over every functional check. Each result: { label, ok, served }. */
async function pass() {
  const out = [];
  const add = (r, ok, label) => out.push({ label, ok: !!ok, served: servedBy(r) });
  const hRes = await req("/api/health");
  let h = null;
  try { h = hRes ? await hRes.clone().json() : null; } catch {}
  const c = h?.config ?? {};
  add(hRes, h?.ready === true && h?.build === BUILD && h?.build !== OLD && c.connectProbe !== "active" && c.connect === true && c.push === true && c.connectTables === true && !c.misnamedPepperKeys,
    `health: ready, build ${h?.build ?? "?"}, connect ${c.connect}, push ${c.push}, tables ${c.connectTables}, probe ${c.connectProbe ?? "absent"}`);
  const w = await req("/welcome");
  const wText = w?.status === 200 ? await w.text() : "";
  add(w, w?.status === 200, `/welcome → ${w?.status ?? "no answer"}`);
  const t = await req("/api/connect/v1/tools/get_today");
  add(t, t?.status === 401, `Connect without a key → ${t?.status ?? "no answer"} (expected 401)`);
  const dp = await req("/api/connect/v1/tools/get_delivery_preferences");
  add(dp, dp?.status === 401, `get_delivery_preferences exists and needs a key → ${dp?.status ?? "no answer"} (expected 401)`);
  const oa = await req("/api/connect/v1/openapi");
  let doc = null;
  try { doc = oa?.ok ? await oa.json() : null; } catch {}
  const ver = String(doc?.info?.["x-briefing-version"] ?? "");
  add(oa, /^\d{4}-\d{2}-\d{2}\.\d+$/.test(ver) && String(doc?.info?.description ?? "").startsWith(`ASSISTANT BRIEFING (v${ver})`), `OpenAPI → ${oa?.status ?? "no answer"}: opens with the assistant briefing, version ${ver || "missing"}`);
  const wasm = await req("/zxing/zxing_reader.wasm");
  const wasmBytes = wasm?.ok ? (await wasm.arrayBuffer()).byteLength : 0;
  add(wasm, wasmBytes > 500_000, `iPhone barcode decoder served (${wasmBytes} bytes)`);
  const sw = await req("/sw.js");
  add(sw, !!sw?.ok && (await sw.text()).includes("/api/push/opened"), "service worker reports opened notifications");
  const json = { method: "POST", headers: { "content-type": "application/json" } };
  const po = await req("/api/push/opened", { ...json, body: '{"nid":"check"}' });
  add(po, po?.status === 401, `push/opened without a session → ${po?.status ?? "no answer"} (expected 401)`);
  const rc = await req("/api/coach/recommendations/x", { ...json, body: '{"action":"accept"}' });
  add(rc, rc?.status === 401, `recommendations without a session → ${rc?.status ?? "no answer"} (expected 401)`);
  const gl = await req("/api/oauth/google/start?mode=login");
  const gs = await req("/api/oauth/google/start?mode=signup");
  const googleOn = !!gl && gl.status >= 300 && gl.status < 400;
  add(gs, googleOn ? gs?.status >= 300 && gs?.status < 400 && String(gs.headers.get("location")).startsWith("https://accounts.google.com/") : gs?.status === 404, `Google sign-up ${googleOn ? "starts (redirects to Google)" : "off, as Google is not configured"}`);
  add(w, w?.status === 200 && (googleOn ? wText.includes("landing-google") : !wText.includes("landing-google")), `landing page ${googleOn ? "offers “המשך עם Google”" : "has no Google button (not configured)"}`);
  const su = await req("/signup");
  add(su, su?.status === 200 && (!googleOn || (await su.text()).includes("המשך עם Google")), `/signup → ${su?.status ?? "no answer"}${googleOn ? " with “המשך עם Google”" : ""}`);
  return out;
}

console.log(`Post-release check — ${APP_URL} (expecting build ${BUILD})\n`);
let results = [];
for (let round = 1; round <= ROUNDS; round++) {
  results = await pass();
  const realFail = results.filter((r) => !r.ok && r.served === BUILD);
  const stale = results.filter((r) => r.served !== BUILD);
  if (realFail.length || !stale.length) break; // a real failure is final; all answered by the new build = done
  if (round < ROUNDS) {
    console.log(`  … ${stale.length} answer(s) still from ${[...new Set(stale.map((r) => r.served ?? "an older build"))].join(", ")} — the edge is switching; retry ${round + 1}/${ROUNDS} in ${WAIT}s`);
    await new Promise((r) => setTimeout(r, WAIT * 1000));
  }
}
for (const r of results) {
  if (r.served !== BUILD) check(false, `${r.label} — answered by ${r.served ?? "an older build (no build header)"}, not ${BUILD}`);
  else check(r.ok, r.label);
}

if (!NO_DB) {
  const q = spawnSync("npx", ["--yes", "wrangler@4.170.0", "d1", "execute", "fitpilot_db_preview", "--remote", "--json", "--command", isWin ? '"SELECT name FROM d1_migrations ORDER BY id"' : "SELECT name FROM d1_migrations ORDER BY id"], {
    encoding: "utf8",
    shell: isWin,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
  });
  let applied = [];
  try {
    applied = jsonOut(q.stdout).flatMap((r) => (r.results ?? []).map((x) => x.name));
  } catch {}
  check(applied.includes("0011_life_coach.sql"), "migration 0011_life_coach.sql applied");
  check(applied.includes("0012_accounts_foods.sql"), "migration 0012_accounts_foods.sql applied");
  check(applied.includes("0013_product_completion.sql"), "migration 0013_product_completion.sql applied");
  check(applied.includes("0014_delivery_prefs.sql"), "migration 0014_delivery_prefs.sql applied");
  check(applied.includes("0015_context_validity.sql"), "migration 0015_context_validity.sql applied");
  check(applied.includes("0009_nutrition_quality.sql") && applied.includes("0010_site_content.sql"), "0009 and 0010 still applied");
}

console.log(problems ? `\n✖ ${problems} check(s) failed.` : "\n✔ Release verified.");
process.exit(problems ? 1 : 0);
