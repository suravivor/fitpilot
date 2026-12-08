#!/usr/bin/env node
// FitPilot — pre-backup / pre-release verification. READ-ONLY: no git writes, no network, no Cloudflare.
//
//   node scripts/verify-release.mjs --stage=backup    live version as deployed (0ed73af+release), ≥145 tests
//   node scripts/verify-release.mjs --stage=release   after applying the release patch, ≥246 tests
//   optional: --min-tests=N  --base=origin/main
//
// Checks, and exits non-zero on any problem:
//  1. Git state (branch, HEAD, changed/untracked counts).
//  2. The full live version is here, not just the patch: files that exist only in 0ed73af
//     (admin, health, welcome, lib/admin) and every migration 0001–0011.
//  3. Tests: every test file and its count; files that are NOT on the base branch (e.g. the 10
//     tests that live only on this computer) are listed by name; the total must reach --min-tests.
//  4. Nothing secret would be committed: no DB backups, probe-key files, .dev.vars/.env, private
//     keys or fpc_ keys in any file git would add. Values are never printed.
//  5. Test-like files that .gitignore would silently drop from the backup.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d}`).split("=").slice(1).join("=");
const STAGE = arg("stage", "release");
// 145 = live release (incl. the 10 tests that exist only on this computer); +34 Life Coach +5 decisions A/B +6 quality fixes.
const MIN_TESTS = Number(arg("min-tests", STAGE === "backup" ? "145" : "246"));
const BASE = arg("base", "origin/main");
const isWin = process.platform === "win32";
let problems = 0;
const say = (s = "") => console.log(s);
const bad = (s) => (problems++, console.log(`  ✖ ${s}`));
const ok = (s) => console.log(`  ✔ ${s}`);
const git = (...a) => spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout?.trim() ?? "";

say(`Stage: ${STAGE} (expects ≥ ${MIN_TESTS} tests)\n`);
say("1) Git state");
say(`     branch: ${git("rev-parse", "--abbrev-ref", "HEAD")}   HEAD: ${git("rev-parse", "--short", "HEAD")}`);
const porcelain = git("status", "--porcelain").split("\n").filter(Boolean);
say(`     changed/untracked entries: ${porcelain.length}`);

say("\n2) The full live version is present (not only the patch)");
const required = [
  "src/app/admin/page.tsx",
  "src/app/api/health/route.ts",
  "src/app/welcome/page.tsx",
  "src/lib/admin.ts",
  "src/app/admin/landing/page.tsx",
  "src/lib/connect/dispatch.ts",
  ...(STAGE === "release" ? ["src/lib/coach/lifecoach.ts", "src/lib/coach/active.ts", "src/lib/oauth/flow.ts", "src/lib/hydration.ts", "scripts/migrate-production.mjs", "scripts/usda-import.mjs", "scripts/moh-import.mjs", "data/usda-he-foods.json", "migrations/0011_life_coach.sql", "migrations/0012_accounts_foods.sql", "migrations/0013_product_completion.sql", "migrations/0014_delivery_prefs.sql", "src/lib/coach/delivery-prefs.ts", "src/lib/coach/learning.ts", "src/lib/connect/guidance.ts", "public/zxing/zxing_reader.wasm"] : []),
  ...["0001_init", "0002_workout_measurements_checkins", "0003_seed_exercises", "0004_meal_prep_and_recommendation_actions", "0005_fitpilot2_coach_platform", "0006_seed_food_reference", "0007_auth_attempts", "0008_connect", "0009_nutrition_quality", "0010_site_content"].map((m) => `migrations/${m}.sql`),
];
for (const f of required) existsSync(join(ROOT, f)) ? ok(f) : bad(`missing: ${f}`);

say("\n3) Tests");
const notOnBase = new Set(
  [...git("diff", "--name-only", "--diff-filter=A", BASE, "--", "tests").split("\n"), ...git("ls-files", "--others", "--exclude-standard", "--", "tests").split("\n")].filter(Boolean)
);
const run = spawnSync("npx", ["vitest", "run", "--reporter=json"], { cwd: ROOT, encoding: "utf8", shell: isWin, maxBuffer: 64 * 1024 * 1024 });
let report = null;
try {
  report = JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
} catch {
  bad("could not read the vitest JSON report");
}
if (report) {
  for (const f of report.testResults ?? []) {
    const rel = f.name.replace(/\\/g, "/").split("/tests/").pop();
    const n = f.assertionResults?.length ?? 0;
    const failed = (f.assertionResults ?? []).filter((a) => a.status !== "passed").length;
    say(`     ${String(n).padStart(3)}  tests/${rel}${notOnBase.has(`tests/${rel}`) ? `   ← not on ${BASE}` : ""}${failed ? `   ✖ ${failed} failing` : ""}`);
  }
  const total = report.numTotalTests ?? 0;
  const passed = report.numPassedTests ?? 0;
  passed === total ? ok(`${passed}/${total} passed`) : bad(`${passed}/${total} passed`);
  total >= MIN_TESTS ? ok(`total ${total} ≥ expected ${MIN_TESTS}`) : bad(`total ${total} < expected ${MIN_TESTS} — some tests are missing`);
}

say("\n4) Nothing secret in what git would add");
const files = git("ls-files", "--cached", "--others", "--exclude-standard").split("\n").filter(Boolean);
const badName = /(^|\/)(\.dev\.vars|\.env(\..*)?|fitpilot-db-backup-.*\.sql|fitpilot-connect-probe-.*\.txt|.*\.pem|.*\.key)$/i;
const badContent = [
  [/fpc_[A-Za-z0-9_-]{43}/, "Connect key (fpc_…)"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/^\s*(AUTH_SECRET|PASSWORD_PEPPER|VAPID_PRIVATE_KEY|CRON_SECRET|CONNECT_PROBE_SHA256)\s*=\s*\S{16,}/m, "secret assignment"],
];
let leaks = 0;
for (const f of files) {
  if (badName.test(f)) { leaks++; bad(`forbidden file would be committed: ${f}`); continue; }
  const p = join(ROOT, f);
  let st;
  try { st = statSync(p); } catch { continue; }
  if (!st.isFile() || st.size > 2_000_000) continue;
  const t = readFileSync(p, "utf8");
  for (const [re, what] of badContent) {
    const m = t.match(re);
    // Placeholders in example files are fine (e.g. "change-me-to-a-long-random-string").
    if (m && !/change-me|example|placeholder|your[-_]|xxxx|<.*>/i.test(m[0])) { leaks++; bad(`${what} in ${f} (value not shown)`); }
  }
}
if (!leaks) ok(`${files.length} files checked, no secrets / probe keys / DB backups`);

say("\n5) Test-like files that .gitignore would drop from the backup");
const ignored = git("ls-files", "--others", "--ignored", "--exclude-standard").split("\n").filter((f) => f && !f.startsWith("node_modules/") && /(^|\/)(tests?|e2e|spec|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/i.test(f));
ignored.length ? ignored.forEach((f) => bad(`ignored, would NOT be backed up: ${f}`)) : ok("none");

say(problems ? `\n✖ ${problems} problem(s). Do not back up or release until they are fixed.` : "\n✔ Ready: full version present, tests complete and green, nothing secret to commit.");
process.exit(problems ? 1 : 0);
