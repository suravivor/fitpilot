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
// No column is ever recognised by guessing. The import runs only from an explicit mapping written against the
// real structure (scripts/moh-recipes-inspect.mjs → data/moh-recipes-mapping.json), naming the exact columns:
//   { "resourceId": "…", "columns": { "recipe": "<exact>", "ingredient": "<exact>", "grams": "<exact>" | "share": "<exact>",
//     "recipeName"?: "<exact>", "ingredientName"?: "<exact>" }, "sharePercent"?: true }
// All or nothing: a missing column, any invalid row, or any ingredient that is not a Tzameret food in FitPilot
// refuses the WHOLE import (with the reasons) — never a partial import.
export function buildRecipesFromMapping(table, mapping, knownCodes) {
  const fail = (error) => ({ statements: [], recipes: 0, ingredients: 0, error });
  const cols = mapping?.columns ?? {};
  const need = ["recipe", "ingredient"];
  for (const k of need) if (!cols[k]) return fail(`mapping has no "${k}" column`);
  if (!!cols.grams === !!cols.share) return fail('mapping must name exactly one of "grams" or "share"');
  if (cols.recipe === cols.ingredient) return fail("recipe and ingredient must be different columns");
  const idx = {};
  for (const [k, name] of Object.entries(cols)) {
    if (!name) continue;
    const i = table.header.indexOf(name);
    if (i < 0) return fail(`column "${name}" (${k}) is not in the table (columns: ${table.header.join(", ")})`);
    idx[k] = i;
  }
  const groups = new Map();
  const badRows = [];
  for (let n = 0; n < table.rows.length; n++) {
    const r = table.rows[n];
    const rc = String(r[idx.recipe] ?? "").trim();
    const ic = String(r[idx.ingredient] ?? "").trim();
    const g = idx.grams !== undefined ? num(r[idx.grams]) : null;
    let sh = idx.share !== undefined ? num(r[idx.share]) : null;
    if (sh != null && mapping.sharePercent) sh = sh / 100;
    const ok = /^[\w-]{1,20}$/.test(rc) && /^[\w-]{1,20}$/.test(ic) && rc !== ic && (idx.grams !== undefined ? g != null && g > 0 && g <= 20000 : sh != null && sh > 0 && sh <= 1);
    if (!ok) { badRows.push(n + 1); continue; }
    const list = groups.get(rc) ?? { name: idx.recipeName !== undefined ? String(r[idx.recipeName] ?? "").trim() || null : null, items: [] };
    list.items.push({ ic, g, sh, name: idx.ingredientName !== undefined ? String(r[idx.ingredientName] ?? "").trim() || null : null });
    groups.set(rc, list);
  }
  if (badRows.length) return fail(`${badRows.length} invalid row(s) (e.g. rows ${badRows.slice(0, 10).join(", ")}): nothing imported`);
  if (!groups.size) return fail("no recipe rows: nothing imported");
  const unknown = [...new Set([...groups.values()].flatMap((x) => x.items.map((i) => i.ic)).filter((c) => !knownCodes.has(c)))];
  if (unknown.length) return fail(`${unknown.length} ingredient code(s) are not Tzameret foods in FitPilot (e.g. ${unknown.slice(0, 10).join(", ")}): nothing imported`);
  const tooLong = [...groups].filter(([, x]) => x.items.length > 80).map(([k]) => k);
  if (tooLong.length) return fail(`recipes with more than 80 ingredients (${tooLong.slice(0, 5).join(", ")}): nothing imported`);
  const statements = [];
  let ingredients = 0;
  for (const [rc, x] of groups) {
    const id = `mohr_${rc}`;
    const total = x.items.every((i) => i.g != null) ? Math.round(x.items.reduce((a, i) => a + i.g, 0) * 10) / 10 : null;
    statements.push(`INSERT OR IGNORE INTO food_recipes (id, source, source_ref, food_item_id, name, total_g) VALUES (${[id, "MOH", rc].map(sql).join(", ")}, ${knownCodes.has(rc) ? sql(`moh_${rc}`) : "NULL"}, ${sql(x.name)}, ${sql(total)});`);
    x.items.forEach((i, pos) => {
      ingredients++;
      statements.push(`INSERT OR IGNORE INTO food_recipe_ingredients (recipe_id, position, ingredient_food_id, source_ingredient_ref, name, grams, share) VALUES (${sql(id)}, ${pos}, ${sql(`moh_${i.ic}`)}, ${sql(i.ic)}, ${sql(i.name)}, ${sql(i.g)}, ${i.sh == null ? "NULL" : String(Math.round(i.sh * 10000) / 10000)});`);
    });
  }
  return { statements, recipes: groups.size, ingredients, linked: [...groups.keys()].filter((k) => knownCodes.has(k)).length, error: null };
}
