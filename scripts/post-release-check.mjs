#!/usr/bin/env node
// FitPilot — the ONE post-release check. Read-only: HTTP GETs + one SELECT on d1_migrations.
//
//   node scripts/post-release-check.mjs --build=<new build stamp> [--old=0ed73af+release-202612061216]
//
// Passes only if ALL hold:
//   • /api/health: ready, build = the new stamp (≠ old), push, connect, connectTables true,
//     connectProbe NOT active, no misnamedPepperKeys
//   • /welcome → 200, Connect tool without a key → 401
//   • migrations 0011, 0012 and 0013 are applied in Production (fitpilot_db_preview = production)
//   • product completion (0013 release): OpenAPI opens with the assistant briefing; the iPhone barcode decoder and
//     the "opened" reporting service worker are served; new endpoints refuse anonymous calls (401);
//     Google sign-up starts exactly when Google sign-in is configured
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

const APP_URL = process.env.FITPILOT_SETUP_URL || "https://fitpilot.pages.dev"; // override only for offline testing
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d ?? ""}`).split("=").slice(1).join("=");
const BUILD = arg("build");
const OLD = arg("old", "0ed73af+release-202612061216");
const isWin = process.platform === "win32";
let problems = 0;
const check = (cond, label) => (cond ? console.log(`  ✔ ${label}`) : (problems++, console.log(`  ✖ ${label}`)));

if (!BUILD) {
  console.error("Usage: node scripts/post-release-check.mjs --build=<new build stamp>");
  process.exit(2);
}

const get = async (path) => {
  try {
    return await fetch(`${APP_URL}${path}`, { cache: "no-store" });
  } catch {
    return null;
  }
};

console.log(`Post-release check — ${APP_URL}\n`);
const hRes = await get("/api/health");
let h = null;
try {
  h = hRes ? await hRes.json() : null;
} catch {}
check(!!h, "/api/health answers");
const c = h?.config ?? {};
check(h?.ready === true, "ready");
check(h?.build === BUILD && h?.build !== OLD, `live build is the new one (${h?.build ?? "?"})`);
check(c.connectProbe !== "active", `probe not active (${c.connectProbe ?? "absent"})`);
check(c.connect === true, "connect on");
check(c.push === true, "push on");
check(c.connectTables === true, "connectTables ok");
check(!c.misnamedPepperKeys, "no misnamed pepper secret");

const w = await get("/welcome");
check(w?.status === 200, `/welcome → ${w?.status ?? "no answer"}`);
const t = await get("/api/connect/v1/tools/get_today");
check(t?.status === 401, `Connect without a key → ${t?.status ?? "no answer"} (expected 401)`);

// ── product completion (read-only, no session) ──
const oa = await get("/api/connect/v1/openapi");
let doc = null;
try { doc = oa ? await oa.json() : null; } catch {}
check(String(doc?.info?.description ?? "").startsWith("ASSISTANT BRIEFING") && !!doc?.info?.["x-briefing-version"], `OpenAPI opens with the assistant briefing (v${doc?.info?.["x-briefing-version"] ?? "?"})`);
const wasm = await get("/zxing/zxing_reader.wasm");
const wasmBytes = wasm?.ok ? (await wasm.arrayBuffer()).byteLength : 0;
check(wasmBytes > 500_000, `iPhone barcode decoder served (${wasmBytes} bytes)`);
const sw = await get("/sw.js");
check(!!sw?.ok && (await sw.text()).includes("/api/push/opened"), "service worker reports opened notifications");
const po = await fetch(`${APP_URL}/api/push/opened`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
check(po?.status === 401, `push/opened without a session → ${po?.status ?? "no answer"} (expected 401)`);
const rc = await fetch(`${APP_URL}/api/coach/recommendations/x`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"action":"accept"}' }).catch(() => null);
check(rc?.status === 401, `recommendations without a session → ${rc?.status ?? "no answer"} (expected 401)`);
const gl = await fetch(`${APP_URL}/api/oauth/google/start?mode=login`, { redirect: "manual" }).catch(() => null);
const gs = await fetch(`${APP_URL}/api/oauth/google/start?mode=signup`, { redirect: "manual" }).catch(() => null);
const googleOn = !!gl && gl.status >= 300 && gl.status < 400;
check(googleOn ? gs?.status >= 300 && gs?.status < 400 && String(gs.headers.get("location")).startsWith("https://accounts.google.com/") : gs?.status === 404, `Google sign-up ${googleOn ? "starts (redirects to Google)" : "off, as Google is not configured"}`);
const wl = await get("/welcome");
const wlText = wl?.ok ? await wl.text() : "";
check(wl?.status === 200 && (googleOn ? wlText.includes("landing-google") : !wlText.includes("landing-google")), `landing page ${googleOn ? "offers “המשך עם Google”" : "has no Google button (not configured)"}`);
const su = await get("/signup");
check(su?.status === 200 && (!googleOn || (await su.text()).includes("המשך עם Google")), `/signup → ${su?.status ?? "no answer"}${googleOn ? " with “המשך עם Google”" : ""}`);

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
check(applied.includes("0009_nutrition_quality.sql") && applied.includes("0010_site_content.sql"), "0009 and 0010 still applied");

console.log(problems ? `\n✖ ${problems} check(s) failed.` : "\n✔ Release verified.");
process.exit(problems ? 1 : 0);
