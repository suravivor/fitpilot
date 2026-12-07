#!/usr/bin/env node
// USDA FoodData Central (SR Legacy, CC0) → FitPilot shared foods with Hebrew names, aliases and household units.
//
// Values come only from the official USDA CSV files. The Hebrew mapping (data/usda-he-foods.json) names the exact
// USDA description for each food; an entry whose description is not found is SKIPPED and reported — never guessed.
// Output is SQL that only adds rows (INSERT OR IGNORE) and marks the matching older generic row as superseded
// (it stays in the database, so diary history and existing references are untouched).
//
//   node scripts/usda-import.mjs --csv=<folder with food.csv + food_nutrient.csv> [--map=data/usda-he-foods.json] --out=usda-foods.sql
// Dependency-free. Exit 1 if fewer than --min (default 60) foods matched.
import { createReadStream, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { createInterface } from "node:readline";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const NUTR = { 1008: "kcal", 1003: "protein", 1004: "fat", 1005: "carbs", 1079: "fiber", 1018: "alcohol", 2000: "sugar" };
// Energy in SR Legacy is nutrient 1008 (kcal). Some exports also carry 2047/2048 (Atwater) — not used.

/** Minimal RFC 4180 line splitter (quoted fields with "" escapes). */
export function splitCsv(line) {
  const out = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function* rows(file) {
  const rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  let header = null;
  for await (const line of rl) {
    if (!line) continue;
    const cells = splitCsv(line);
    if (!header) { header = cells.map((h) => h.replace(/^﻿/, "")); continue; }
    yield Object.fromEntries(header.map((h, i) => [h, cells[i]]));
  }
}

const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
const sql = (v) => (v == null ? "NULL" : typeof v === "number" ? String(Math.round(v * 100) / 100) : `'${String(v).replace(/'/g, "''")}'`);

/** Finds the CSV folder inside an extracted archive (the zip contains one sub-folder). */
export function findCsvDir(dir) {
  if (existsSync(join(dir, "food.csv"))) return dir;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { const f = findCsvDir(p); if (f) return f; }
  }
  return null;
}

export async function buildImport({ csvDir, map, release = "2018-04" }) {
  const wanted = new Map(); // normalized description → entry keys
  for (const f of map.foods) for (const d of f.descriptions) wanted.set(norm(d), [...(wanted.get(norm(d)) ?? []), f.key]);
  const fdcByDesc = new Map();
  for await (const r of rows(join(csvDir, "food.csv"))) {
    const d = norm(r.description ?? "");
    if (wanted.has(d) && !fdcByDesc.has(d)) fdcByDesc.set(d, r.fdc_id);
  }
  const ids = new Set(fdcByDesc.values());
  const nutr = new Map();
  for await (const r of rows(join(csvDir, "food_nutrient.csv"))) {
    if (!ids.has(r.fdc_id)) continue;
    const k = NUTR[Number(r.nutrient_id)];
    if (!k) continue;
    const v = Number(r.amount);
    if (!Number.isFinite(v)) continue;
    const n = nutr.get(r.fdc_id) ?? {};
    n[k] = v;
    nutr.set(r.fdc_id, n);
  }
  const matched = [], skipped = [];
  const stmts = [];
  for (const f of map.foods) {
    const desc = f.descriptions.map(norm).find((d) => fdcByDesc.has(d));
    const fdc = desc ? fdcByDesc.get(desc) : null;
    const n = fdc ? nutr.get(fdc) : null;
    if (!fdc || !n || n.kcal == null || n.protein == null || n.carbs == null || n.fat == null) {
      skipped.push({ key: f.key, reason: !fdc ? "description not found" : "core nutrients missing" });
      continue;
    }
    const id = `usda_${fdc}`;
    const first = f.units[0];
    stmts.push(
      `INSERT OR IGNORE INTO food_items (id, user_id, name, name_en, aliases, category, default_unit, calories_per_100, protein_per_100, carbs_per_100, fat_per_100, fiber_per_100, alcohol_per_100, sugar_per_100, serving_g, serving_label, units, source, verified, source_ref, source_updated_at) VALUES (` +
        [id, null, f.he, f.descriptions[0], f.aliases, f.category, f.category === "drink" ? "ml" : "g", n.kcal, n.protein, n.carbs, n.fat, n.fiber ?? null, n.alcohol ?? null, n.sugar ?? null, first?.g ?? null, first?.label ?? null, JSON.stringify(f.units), "USDA", 1, String(fdc), release].map(sql).join(", ") +
        `);`
    );
    if (f.replaces)
      stmts.push(`UPDATE food_items SET superseded_by = ${sql(id)} WHERE id = ${sql(f.replaces)} AND user_id IS NULL AND superseded_by IS NULL AND source <> 'USDA' AND EXISTS (SELECT 1 FROM food_items WHERE id = ${sql(id)});`);
    matched.push({ key: f.key, fdc, kcal: n.kcal, protein: n.protein });
  }
  stmts.push(`UPDATE food_sources SET imported_at = datetime('now') WHERE id = 'USDA_SR_LEGACY';`);
  return { sql: stmts.join("\n") + "\n", matched, skipped };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d ?? ""}`).split("=").slice(1).join("=");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const csv = arg("csv");
  const out = arg("out", "usda-foods.sql");
  const min = Number(arg("min", "60"));
  if (!csv) { console.error("usage: --csv=<dir> [--out=usda-foods.sql]"); process.exit(2); }
  const dir = findCsvDir(csv);
  if (!dir) { console.error("food.csv not found under " + csv); process.exit(1); }
  const map = JSON.parse(readFileSync(arg("map", join(root, "data/usda-he-foods.json")), "utf8"));
  const r = await buildImport({ csvDir: dir, map });
  writeFileSync(out, r.sql);
  console.log(`USDA import: ${r.matched.length} matched, ${r.skipped.length} skipped → ${out}`);
  for (const s of r.skipped) console.log(`  skipped ${s.key}: ${s.reason}`);
  if (r.matched.length < min) { console.error(`Fewer than ${min} foods matched — not importing.`); process.exit(1); }
}
