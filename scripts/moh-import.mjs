#!/usr/bin/env node
// Israeli Ministry of Health national nutrient database ("Tzameret", data.gov.il: nutrition-database,
// file moh_mitzrachim) → FitPilot shared foods, source 'MOH'. For the owner's private use.
//
// Values are taken as published, per 100 g. Columns are found by their known names; if a required column
// is missing the import stops (nothing is guessed). Rows with impossible values are skipped and counted.
// Output: SQL that only ADDS rows (INSERT OR IGNORE, ids moh_<code>) — nothing existing is changed.
//
// Household units (cup, spoon, slice, package…) come from two separate files of the same dataset:
//   moh_yehidot_mida.csv              unit code → unit name
//   moh_yehidot_mida_lemitzrachim.csv food code + unit code → grams for one unit
// They are optional: if missing or not recognised with certainty, foods are imported without units.
//
//   node scripts/moh-import.mjs --csv=moh_mitzrachim.csv [--units=moh_yehidot_mida.csv --food-units=moh_yehidot_mida_lemitzrachim.csv] --out=moh-foods.sql [--min=1000]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { splitCsv } from "./usda-import.mjs";

const COLS = {
  code: ["smlmitzrach", "code", "Code"],
  name: ["shmmitzrach", "שם מצרך", "name"],
  nameEn: ["english_name", "englishname"],
  kcal: ["food_energy", "energy", "calories"],
  protein: ["protein"],
  fat: ["total_fat", "fat"],
  carbs: ["carbohydrates", "carbohydrate", "total_carbohydrates"],
  fiber: ["total_dietary_fiber", "dietary_fiber", "fiber"],
  sugar: ["total_sugars", "sugars"],
  alcohol: ["alcohol"],
};
const REQUIRED = ["code", "name", "kcal", "protein", "fat", "carbs"];

/** UTF-8 if it decodes cleanly, otherwise Windows-1255 (older Hebrew exports). */
export function decodeHebrew(buf) {
  const utf = new TextDecoder("utf-8").decode(buf);
  if (!utf.includes("�") && /[֐-׿]/.test(utf)) return utf.replace(/^﻿/, "");
  try { return new TextDecoder("windows-1255").decode(buf); } catch { return utf; }
}

function splitLines(text) {
  // CSV rows may contain quoted newlines: join physical lines until quotes balance.
  const out = [];
  let cur = "";
  for (const line of text.split(/\r?\n/)) {
    cur = cur ? `${cur}\n${line}` : line;
    if ((cur.match(/"/g) ?? []).length % 2 === 0) { if (cur.trim()) out.push(cur); cur = ""; }
  }
  return out;
}

const num = (v) => { const n = Number(String(v ?? "").trim().replace(",", ".")); return Number.isFinite(n) ? n : null; };
const sql = (v) => (v == null ? "NULL" : typeof v === "number" ? String(Math.round(v * 100) / 100) : `'${String(v).replace(/'/g, "''")}'`);

const HEB = /[\u0590-\u05FF]/;
const csvTable = (text) => { const lines = splitLines(text); return { header: splitCsv(lines[0]).map((h) => h.trim().replace(/^\uFEFF/, "").toLowerCase()), rows: lines.slice(1).map(splitCsv) }; };
/** CKAN datastore records → the same table shape (the "_id" row number is dropped). */
export function recordsTable(fields, records) {
  const names = fields.map((f) => (typeof f === "string" ? f : f.id)).filter((n) => n !== "_id");
  return { header: names.map((n) => n.trim().toLowerCase()), rows: records.map((r) => names.map((n) => (r[n] == null ? "" : String(r[n])))) };
}

/** Unit names table + unit weights table → Map(foodCode → [{label, g}]). Never guesses a column. */
export function unitsFromTables(u, f) {
  if (!u || !f) return { map: new Map(), error: "unit tables not provided" };
  const uCols = u.header.map((h, i) => i).filter((i) => u.header[i] !== "_id");
  // unit names: the one column whose values are Hebrew text; code: the other one, numeric.
  const nameCol = uCols.find((i) => u.rows.slice(0, 20).filter((r) => HEB.test(r[i] ?? "")).length >= Math.min(5, u.rows.length));
  const codeCol = uCols.find((i) => i !== nameCol && u.rows.slice(0, 20).every((r) => /^\s*\d+\s*$/.test(r[i] ?? "")));
  if (nameCol == null || codeCol == null) return { map: new Map(), error: `unit names table not recognised (columns: ${u.header.join(", ")})` };
  const unitName = new Map(u.rows.map((r) => [String(r[codeCol]).trim(), String(r[nameCol]).trim().replace(/\s+/g, " ")]));
  const fi = (re) => f.header.findIndex((h) => h !== "_id" && re.test(h));
  const food = fi(/mitzrach/), unit = fi(/mida|yehid|unit/), grams = fi(/mishkal|weight|gram|grm|mass/);
  if (food < 0 || unit < 0 || grams < 0 || new Set([food, unit, grams]).size < 3) return { map: new Map(), error: `unit weights table not recognised (columns: ${f.header.join(", ")})` };
  const map = new Map();
  let bad = 0;
  for (const r of f.rows) {
    const code = String(r[food] ?? "").trim();
    const label = unitName.get(String(r[unit] ?? "").trim());
    const g = num(r[grams]);
    if (!code || !label || g == null || g <= 0 || g > 5000 || /^(\d+\s*)?(גרם|גרמים|ג׳|גר׳?)$/.test(label)) { bad++; continue; }
    const list = map.get(code) ?? [];
    if (list.length < 10 && !list.some((x) => x.label === label)) list.push({ label, g: Math.round(g * 10) / 10 });
    map.set(code, list);
  }
  return { map, error: null, skipped: bad, unitNames: unitName.size };
}
export const parseMohUnits = (unitsText, foodUnitsText) => (!unitsText || !foodUnitsText ? { map: new Map(), error: "unit files not provided" } : unitsFromTables(csvTable(unitsText), csvTable(foodUnitsText)));

/** Which required columns exist in the foods table (by their published names). */
export function foodColumns(header) {
  const col = {};
  for (const [k, names] of Object.entries(COLS)) col[k] = header.findIndex((h) => names.map((n) => n.toLowerCase()).includes(h));
  return { col, missing: REQUIRED.filter((k) => col[k] < 0) };
}

/**
 * Foods table → SQL statements. Added rows only: INSERT OR IGNORE by id moh_<code> (source + original code),
 * so a re-run never duplicates or overwrites. Units are also filled into MOH rows that have none yet (never replaced).
 */
export function buildMohFromTable(table, { release = null, units = new Map() } = {}) {
  const { col, missing } = foodColumns(table.header);
  if (missing.length) return { statements: [], sql: "", imported: 0, skipped: 0, reasons: {}, error: `required columns not found: ${missing.join(", ")} (found: ${table.header.slice(0, 30).join(", ")})` };
  const seen = new Set();
  const statements = [];
  const reasons = { missing_code_or_name: 0, impossible_values: 0, duplicate_code: 0 };
  let withUnits = 0, hebrewNames = 0;
  for (const c of table.rows) {
    const get = (k) => (col[k] >= 0 ? c[col[k]] : null);
    const code = String(get("code") ?? "").trim();
    const name = String(get("name") ?? "").trim().replace(/\s+/g, " ");
    if (!code || !/^[\w-]{1,20}$/.test(code) || !name || name.length > 160) { reasons.missing_code_or_name++; continue; }
    const v = { kcal: num(get("kcal")), protein: num(get("protein")), fat: num(get("fat")), carbs: num(get("carbs")), fiber: num(get("fiber")), sugar: num(get("sugar")), alcohol: num(get("alcohol")) };
    const plausible = v.kcal != null && v.kcal >= 0 && v.kcal <= 902 && [v.protein, v.fat, v.carbs].every((x) => x != null && x >= 0 && x <= 100) && v.protein + v.fat + v.carbs <= 101;
    if (!plausible) { reasons.impossible_values++; continue; }
    if (seen.has(code)) { reasons.duplicate_code++; continue; }
    seen.add(code);
    if (HEB.test(name)) hebrewNames++;
    const en = col.nameEn >= 0 ? String(get("nameEn") ?? "").trim() || null : null;
    const u = units.get(code) ?? [];
    if (u.length) withUnits++;
    statements.push(
      `INSERT OR IGNORE INTO food_items (id, user_id, name, name_en, aliases, category, default_unit, calories_per_100, protein_per_100, carbs_per_100, fat_per_100, fiber_per_100, alcohol_per_100, sugar_per_100, serving_g, serving_label, units, source, verified, source_ref, source_updated_at) VALUES (` +
        [`moh_${code}`, null, name, en, null, null, "g", v.kcal, v.protein, v.carbs, v.fat, v.fiber, v.alcohol && v.alcohol > 0 ? v.alcohol : null, v.sugar, u[0]?.g ?? null, u[0]?.label ?? null, u.length ? JSON.stringify(u) : null, "MOH", 1, code, release].map(sql).join(", ") +
        `);`
    );
    if (u.length)
      statements.push(`UPDATE food_items SET units = ${sql(JSON.stringify(u))}, serving_g = ${sql(u[0].g)}, serving_label = ${sql(u[0].label)} WHERE id = ${sql(`moh_${code}`)} AND source = 'MOH' AND units IS NULL;`);
  }
  const imported = seen.size;
  const skipped = Object.values(reasons).reduce((a, b) => a + b, 0);
  return { statements, sql: statements.join("\n") + "\n" + `UPDATE food_sources SET imported_at = datetime('now') WHERE id = 'MOH_TZAMERET';\n`, imported, skipped, reasons, withUnits, hebrewNames, error: null };
}
export const buildMohImport = (text, opts) => buildMohFromTable(csvTable(text), opts);

// ── Recipes ("מתכונים" / composition of dishes) ──────────────────────────────────────────────────────
// The recipe table's layout is recognised by column NAMES only; anything ambiguous stops the import with the
// columns listed (nothing is guessed). Every ingredient code must be a Tzameret food FitPilot already has —
// if fewer than 90% are, the table is not what we think it is and nothing is imported.
const RCOLS = {
  recipe: [/^(mmitzrach|smlmitzrach_matkon|sml_?matkon|kod_?matkon|recipe(_code|_id)?|matkon(_code)?)$/],
  ingredient: [/^(smlmitzrach_rechiv|sml_?rechiv|kod_?rechiv|rechiv(_code)?|ingredient(_code|_id)?|mitzrach_rechiv|smlmitzrach)$/],
  grams: [/^(mishkal|kamut|grams?|weight|mishkal_gr|kamut_gr|amount_g)$/],
  share: [/^(achuz|ahuz|percent(age)?|share)$/],
  recipeName: [/^(shmmatkon|shm_?matkon|recipe_name|shmmitzrach)$/],
  ingredientName: [/^(shmrechiv|shm_?rechiv|ingredient_name)$/],
};
export function recipeColumns(header) {
  const col = {};
  for (const [k, res] of Object.entries(RCOLS)) {
    const hits = header.map((h, i) => (res.some((re) => re.test(h)) ? i : -1)).filter((i) => i >= 0);
    col[k] = hits.length === 1 ? hits[0] : hits.length > 1 ? -2 : -1; // -2 = ambiguous
  }
  // The recipe and ingredient codes must be two different, unambiguous columns; and grams or a percentage.
  if (col.ingredient >= 0 && col.recipe === col.ingredient) col.recipe = -2;
  const problems = ["recipe", "ingredient"].filter((k) => col[k] < 0).map((k) => `${k} column ${col[k] === -2 ? "ambiguous" : "not found"}`);
  if (col.grams < 0 && col.share < 0) problems.push("no grams or percentage column");
  return { col, problems };
}

/**
 * Recipe table → SQL (INSERT OR IGNORE only). knownCodes: Tzameret food codes already in FitPilot (moh_<code>).
 * Returns { error } without statements when the layout is not recognised or the codes don't match foods.
 */
export function buildRecipesFromTable(table, knownCodes) {
  const { col, problems } = recipeColumns(table.header);
  if (problems.length) return { statements: [], recipes: 0, ingredients: 0, error: `recipes table not recognised: ${problems.join("; ")} (columns: ${table.header.join(", ")})` };
  const groups = new Map();
  let bad = 0;
  for (const r of table.rows) {
    const rc = String(r[col.recipe] ?? "").trim();
    const ic = String(r[col.ingredient] ?? "").trim();
    const g = col.grams >= 0 ? num(r[col.grams]) : null;
    let sh = col.share >= 0 ? num(r[col.share]) : null;
    if (sh != null && sh > 1) sh = sh / 100;
    if (!/^[\w-]{1,20}$/.test(rc) || !/^[\w-]{1,20}$/.test(ic) || rc === ic || (g == null && sh == null) || (g != null && (g <= 0 || g > 20000)) || (sh != null && (sh <= 0 || sh > 1))) { bad++; continue; }
    const list = groups.get(rc) ?? { name: col.recipeName >= 0 ? String(r[col.recipeName] ?? "").trim() || null : null, items: [] };
    if (list.items.length < 60) list.items.push({ ic, g, sh, name: col.ingredientName >= 0 ? String(r[col.ingredientName] ?? "").trim() || null : null });
    groups.set(rc, list);
  }
  const allIng = [...groups.values()].flatMap((x) => x.items.map((i) => i.ic));
  const matched = allIng.filter((c) => knownCodes.has(c)).length;
  const matchRate = allIng.length ? matched / allIng.length : 0;
  if (!groups.size) return { statements: [], recipes: 0, ingredients: 0, error: `no usable recipe rows (${bad} rows rejected)` };
  if (matchRate < 0.9) return { statements: [], recipes: 0, ingredients: 0, error: `only ${Math.round(matchRate * 100)}% of ingredient codes are Tzameret foods in FitPilot (need 90%): not imported` };
  const statements = [];
  let ingredients = 0;
  for (const [rc, x] of groups) {
    const id = `mohr_${rc}`;
    const total = x.items.every((i) => i.g != null) ? x.items.reduce((a, i) => a + i.g, 0) : null;
    statements.push(`INSERT OR IGNORE INTO food_recipes (id, source, source_ref, food_item_id, name, total_g) VALUES (${[id, "MOH", rc].map(sql).join(", ")}, ${knownCodes.has(rc) ? sql(`moh_${rc}`) : "NULL"}, ${sql(x.name)}, ${sql(total)});`);
    x.items.forEach((i, pos) => {
      ingredients++;
      statements.push(`INSERT OR IGNORE INTO food_recipe_ingredients (recipe_id, position, ingredient_food_id, source_ingredient_ref, name, grams, share) VALUES (${sql(id)}, ${pos}, ${knownCodes.has(i.ic) ? sql(`moh_${i.ic}`) : "NULL"}, ${sql(i.ic)}, ${sql(i.name)}, ${sql(i.g)}, ${i.sh == null ? "NULL" : String(Math.round(i.sh * 10000) / 10000)});`);
    });
  }
  return { statements, recipes: groups.size, ingredients, rejectedRows: bad, matchRate: Math.round(matchRate * 1000) / 10, error: null };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d ?? ""}`).split("=").slice(1).join("=");
  const csv = arg("csv");
  if (!csv) { console.error("usage: --csv=moh_mitzrachim.csv --out=moh-foods.sql"); process.exit(2); }
  const uf = arg("units"), fuf = arg("food-units");
  const units = uf && fuf ? parseMohUnits(decodeHebrew(readFileSync(uf)), decodeHebrew(readFileSync(fuf))) : { map: new Map(), error: "unit files not downloaded" };
  const r = buildMohImport(decodeHebrew(readFileSync(csv)), { release: arg("release") || null, units: units.map });
  if (r.error) { console.error(`MOH import: ${r.error}`); process.exit(1); }
  writeFileSync(arg("out", "moh-foods.sql"), r.sql);
  console.log(`MOH import: ${r.imported} foods, ${r.skipped} skipped; units: ${units.error ? `none (${units.error})` : `${r.withUnits} foods with household units`}`);
  if (r.imported < Number(arg("min", "1000"))) { console.error("Fewer foods than expected — not importing."); process.exit(1); }
}
