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
/** Parses the two unit files into Map(foodCode → [{label, g}]). Returns { map, error }. Never guesses a column. */
export function parseMohUnits(unitsText, foodUnitsText) {
  if (!unitsText || !foodUnitsText) return { map: new Map(), error: "unit files not provided" };
  const read = (text) => { const lines = splitLines(text); return { header: splitCsv(lines[0]).map((h) => h.trim().replace(/^\uFEFF/, "").toLowerCase()), rows: lines.slice(1).map(splitCsv) }; };
  const u = read(unitsText);
  const uCols = u.header.map((h, i) => i).filter((i) => u.header[i] !== "_id");
  // unit names: the one non-id column whose values are Hebrew text; code: the other one, numeric.
  const nameCol = uCols.find((i) => u.rows.slice(0, 20).filter((r) => HEB.test(r[i] ?? "")).length >= Math.min(5, u.rows.length));
  const codeCol = uCols.find((i) => i !== nameCol && u.rows.slice(0, 20).every((r) => /^\s*\d+\s*$/.test(r[i] ?? "")));
  if (nameCol == null || codeCol == null) return { map: new Map(), error: `unit names file not recognised (columns: ${u.header.join(", ")})` };
  const unitName = new Map(u.rows.map((r) => [String(r[codeCol]).trim(), String(r[nameCol]).trim().replace(/\s+/g, " ")]));
  const f = read(foodUnitsText);
  const fi = (re) => f.header.findIndex((h) => h !== "_id" && re.test(h));
  const food = fi(/mitzrach/), unit = fi(/mida|yehid|unit/), grams = fi(/mishkal|weight|gram|grm|mass/);
  if (food < 0 || unit < 0 || grams < 0 || new Set([food, unit, grams]).size < 3) return { map: new Map(), error: `unit weights file not recognised (columns: ${f.header.join(", ")})` };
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
  return { map, error: null, skipped: bad };
}

export function buildMohImport(text, { release = null, units = new Map() } = {}) {
  const lines = splitLines(text);
  const header = splitCsv(lines[0]).map((h) => h.trim().replace(/^﻿/, "").toLowerCase());
  const col = {};
  for (const [k, names] of Object.entries(COLS)) col[k] = header.findIndex((h) => names.map((n) => n.toLowerCase()).includes(h));
  const missing = REQUIRED.filter((k) => col[k] < 0);
  if (missing.length) return { sql: "", imported: 0, skipped: 0, error: `required columns not found: ${missing.join(", ")} (found: ${header.slice(0, 20).join(", ")})` };
  const seen = new Set();
  const stmts = [];
  let skipped = 0, withUnits = 0;
  for (const line of lines.slice(1)) {
    const c = splitCsv(line);
    const get = (k) => (col[k] >= 0 ? c[col[k]] : null);
    const code = String(get("code") ?? "").trim();
    const name = String(get("name") ?? "").trim().replace(/\s+/g, " ");
    const v = { kcal: num(get("kcal")), protein: num(get("protein")), fat: num(get("fat")), carbs: num(get("carbs")), fiber: num(get("fiber")), sugar: num(get("sugar")), alcohol: num(get("alcohol")) };
    const plausible =
      code && /^[\w-]{1,20}$/.test(code) && name && name.length <= 160 &&
      v.kcal != null && v.kcal >= 0 && v.kcal <= 902 &&
      [v.protein, v.fat, v.carbs].every((x) => x != null && x >= 0 && x <= 100) &&
      v.protein + v.fat + v.carbs <= 101;
    if (!plausible || seen.has(code)) { skipped++; continue; }
    seen.add(code);
    const en = col.nameEn >= 0 ? String(get("nameEn") ?? "").trim() || null : null;
    const u = units.get(code) ?? [];
    if (u.length) withUnits++;
    stmts.push(
      `INSERT OR IGNORE INTO food_items (id, user_id, name, name_en, aliases, category, default_unit, calories_per_100, protein_per_100, carbs_per_100, fat_per_100, fiber_per_100, alcohol_per_100, sugar_per_100, serving_g, serving_label, units, source, verified, source_ref, source_updated_at) VALUES (` +
        [`moh_${code}`, null, name, en, null, null, "g", v.kcal, v.protein, v.carbs, v.fat, v.fiber, v.alcohol && v.alcohol > 0 ? v.alcohol : null, v.sugar, u[0]?.g ?? null, u[0]?.label ?? null, u.length ? JSON.stringify(u) : null, "MOH", 1, code, release].map(sql).join(", ") +
        `);`
    );
  }
  stmts.push(`UPDATE food_sources SET imported_at = datetime('now') WHERE id = 'MOH_TZAMERET';`);
  return { sql: stmts.join("\n") + "\n", imported: stmts.length - 1, skipped, withUnits, error: null };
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
