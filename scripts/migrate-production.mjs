#!/usr/bin/env node
// Guarded D1 migrations for FitPilot Production.
//
// IMPORTANT: the D1 database named "fitpilot_db_preview" IS the Production database
// (historical name). There is no isolated preview database behind this binding.
//
//   node scripts/migrate-production.mjs            → read-only: checks target + lists pending migrations
//   node scripts/migrate-production.mjs --apply    → full backup first, then applies pending migrations
//
// Optional guards (recommended for every release):
//   --expect=0011_life_coach.sql         the pending list must be EXACTLY this (comma-separated, in order)
//   --require-applied=0009_nutrition_quality.sql,0010_site_content.sql   must already be applied
//
// Stops (and changes nothing) if:
//   • wrangler.toml's DB binding does not point to the expected Production database id
//   • wrangler is not logged in
//   • the backup fails or is empty
// It never deploys, never touches secrets and never prints secret values.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline/promises";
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

const WRANGLER = "wrangler@4.170.0";
const PROD_DB = { binding: "DB", name: "fitpilot_db_preview", id: "8bb17311-926c-4dcf-bb56-f09c9332218e" };
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const APPLY = process.argv.includes("--apply");
const listArg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? "").split("=")[1]?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
const EXPECT = listArg("expect");
const REQUIRE_APPLIED = listArg("require-applied");
const isWin = process.platform === "win32";

const say = (s = "") => console.log(s);
function stop(msg, detail) {
  console.error(`\n✖ ${msg}`);
  if (detail) console.error(String(detail).trim().split("\n").slice(-20).join("\n"));
  console.error("\nNothing was changed.");
  process.exit(1);
}
function wrangler(args, input = "") {
  // On Windows npx runs through a shell, so arguments with spaces (SQL) must be quoted by hand.
  const argv = ["--yes", WRANGLER, ...args].map((a) => (isWin && /\s/.test(a) ? `"${a}"` : a));
  const r = spawnSync("npx", argv, { cwd: ROOT, input, encoding: "utf8", shell: isWin, env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" }, maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}
function pending() {
  const r = wrangler(["d1", "migrations", "list", PROD_DB.name, "--remote"]);
  if (r.code !== 0) stop("Could not read pending migrations.", r.out);
  if (/no migrations to apply/i.test(r.out)) return [];
  return [...new Set(r.out.match(/\d{4}_[a-z0-9_]+\.sql/gi) ?? [])];
}

say("FitPilot — Production D1 migrations\n");
const toml = readFileSync(join(ROOT, "wrangler.toml"), "utf8");
if (!toml.includes(`database_name = "${PROD_DB.name}"`) || !toml.includes(`database_id = "${PROD_DB.id}"`))
  stop(`wrangler.toml does not point to the known Production database (${PROD_DB.name}). Check the target before migrating.`);
say(`Target: ${PROD_DB.name} (${PROD_DB.id}) — this is PRODUCTION.`);

const who = wrangler(["whoami"]);
if (who.code !== 0 || /not authenticated/i.test(who.out)) stop("Wrangler is not logged in. Run: npx wrangler login");

// Already-applied migrations (read-only SELECT on the d1_migrations table).
if (REQUIRE_APPLIED.length) {
  const q = wrangler(["d1", "execute", PROD_DB.name, "--remote", "--json", "--command", "SELECT name FROM d1_migrations ORDER BY id"]);
  if (q.code !== 0) stop("Could not read the applied migrations.", q.out);
  let applied = [];
  try {
    applied = jsonOut(q.out).flatMap((r) => (r.results ?? []).map((x) => x.name));
  } catch {
    stop("Could not parse the applied migrations list.", q.out);
  }
  const missing = REQUIRE_APPLIED.filter((m) => !applied.includes(m));
  if (missing.length) stop(`Expected these to be applied already, but they are not: ${missing.join(", ")}`);
  say(`Already applied (checked): ${REQUIRE_APPLIED.join(", ")}`);
}

const list = pending();
say(`Pending: ${list.length ? list.join(", ") : "none"}`);
if (EXPECT.length && list.join() !== EXPECT.join()) stop(`Pending migrations are not exactly ${EXPECT.join(", ")}. Not continuing.`);
if (!list.length) process.exit(0);
if (!APPLY) {
  say("\nRead-only run. To back up and apply, run again with --apply.");
  process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`\nAbout to back up Production and apply: ${list.join(", ")}\nType "yes" to continue: `)).trim().toLowerCase();
rl.close();
if (answer !== "yes" && answer !== "כן") stop("Cancelled.");

const file = join(homedir(), `fitpilot-db-backup-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.sql`);
say("Backing up the full database…");
const ex = wrangler(["d1", "export", PROD_DB.name, "--remote", "--output", file]);
if (ex.code !== 0 || !existsSync(file) || statSync(file).size < 1024) stop("Backup failed or is empty. No migration was applied.", ex.out);
say(`  ✔ backup: ${file}`);

say(`Applying ${list.join(", ")}…`);
const ap = wrangler(["d1", "migrations", "apply", PROD_DB.name, "--remote"], "y\n");
if (ap.code !== 0) {
  console.error(ap.out.split("\n").slice(-20).join("\n"));
  console.error(`\n✖ A migration failed. Backup: ${file}. Nothing was deployed.`);
  process.exit(1);
}
const left = pending();
if (left.length) stop(`Still pending after apply: ${left.join(", ")}`);
say("  ✔ applied. This script does not deploy; deploy the matching build separately.");
