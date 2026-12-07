#!/usr/bin/env node
// Ministry of Health (Tzameret) recipes — READ-ONLY structure inspection. Imports nothing, touches no database.
//
// Reads every resource of the Tzameret dataset on data.gov.il except the foods table (and, read-only, the copy saved
// by the earlier import under ~/FitPilot-licenses/moh-tzameret-*/recipes-*.json), and writes what is really there:
// resource names, record counts, the exact column names (Hebrew or not) with their types, and sample rows.
// The recipe import runs only from a mapping written against this report (data/moh-recipes-mapping.json).
//
//   node scripts/moh-recipes-inspect.mjs [--out=<folder>]
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CKAN = process.env.FITPILOT_CKAN || "https://data.gov.il/api/3/action";
const MOH_MAIN = "c3cb0630-0650-46c1-a068-82d575c094b2";
const HOME = process.env.FITPILOT_HOME || homedir();
const SAMPLE = 8;

async function ckan(action, params) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(`${CKAN}/${action}?${new URLSearchParams(params)}`, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FitPilot-inspector", accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      if (j?.success !== true) throw new Error(`success=${j?.success}`);
      return j.result;
    } catch (e) {
      last = e;
      await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
    }
  }
  throw new Error(`${action}: ${last?.message}`);
}

/** Structure of the dataset's resources from the live API. */
export async function inspectOnline() {
  const res = await ckan("resource_show", { id: MOH_MAIN });
  const pkg = await ckan("package_show", { id: res.package_id });
  const out = [];
  for (const r of pkg.resources ?? []) {
    const item = { source: "data.gov.il", id: r.id, name: r.name ?? null, description: r.description ?? null, url: r.url ?? null, format: r.format ?? null, datastore: r.datastore_active !== false, isFoodsTable: r.id === MOH_MAIN };
    if (item.datastore) {
      try {
        const page = await ckan("datastore_search", { resource_id: r.id, limit: String(SAMPLE) });
        item.total = Number(page.total);
        item.fields = (page.fields ?? []).map((f) => ({ id: f.id, type: f.type ?? null }));
        item.sample = page.records ?? [];
      } catch (e) {
        item.error = e.message;
      }
    }
    out.push(item);
  }
  return { dataset: { id: pkg.id, name: pkg.name, title: pkg.title, license: pkg.license_title ?? pkg.license_id ?? null, modified: pkg.metadata_modified ?? null }, resources: out };
}

/** Structure of the copy saved by the earlier import (read-only; never changed). */
export function inspectLocal(home = HOME) {
  const base = join(home, "FitPilot-licenses");
  if (!existsSync(base)) return [];
  const out = [];
  for (const d of readdirSync(base).filter((x) => /^moh-tzameret-/.test(x)).sort())
    for (const f of readdirSync(join(base, d)).filter((x) => /\.json$/i.test(x))) {
      const path = join(base, d, f);
      try {
        const x = JSON.parse(readFileSync(path, "utf8"));
        if (!Array.isArray(x.records)) continue;
        const fields = Array.isArray(x.fields) && x.fields.length ? x.fields.map((y) => (typeof y === "string" ? { id: y, type: null } : { id: y.id, type: y.type ?? null })) : Object.keys(x.records[0] ?? {}).map((id) => ({ id, type: null }));
        out.push({ source: "local copy", path, total: x.total ?? x.records.length, records: x.records.length, fields, sample: x.records.slice(0, SAMPLE) });
      } catch (e) {
        out.push({ source: "local copy", path, error: e.message });
      }
    }
  return out;
}

export function reportText(online, onlineError, local) {
  const L = [];
  L.push("FitPilot — מבנה טבלאות המתכונים של צמרת (קריאה בלבד; לא יובא דבר)");
  L.push(`נוצר: ${new Date().toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}`);
  L.push("");
  if (online) {
    L.push(`מאגר: ${online.dataset.title ?? online.dataset.name ?? "?"} (${online.dataset.id ?? "?"}) · רישיון: ${online.dataset.license ?? "?"} · עודכן: ${online.dataset.modified ?? "?"}`);
    for (const r of online.resources) {
      L.push("");
      L.push(`■ ${r.name ?? "(ללא שם)"}${r.isFoodsTable ? "  [טבלת המזונות — כבר מיובאת]" : ""}`);
      L.push(`  id: ${r.id} · פורמט: ${r.format ?? "?"} · רשומות: ${r.total ?? "?"}${r.error ? ` · שגיאה: ${r.error}` : ""}`);
      if (r.description) L.push(`  תיאור: ${r.description}`);
      if (r.fields) L.push(`  עמודות (${r.fields.length}): ${r.fields.map((f) => `${f.id}${f.type ? `:${f.type}` : ""}`).join(" | ")}`);
      for (const s of r.sample ?? []) L.push(`    ${JSON.stringify(s)}`);
    }
  } else L.push(`data.gov.il לא היה זמין: ${onlineError}`);
  L.push("");
  L.push(`עותק מקומי (קריאה בלבד): ${local.length ? "" : "לא נמצא"}`);
  for (const r of local) {
    L.push(`■ ${r.path}${r.error ? ` · שגיאה: ${r.error}` : ` · רשומות: ${r.records} (מתוך ${r.total})`}`);
    if (r.fields) L.push(`  עמודות (${r.fields.length}): ${r.fields.map((f) => `${f.id}${f.type ? `:${f.type}` : ""}`).join(" | ")}`);
    for (const s of r.sample ?? []) L.push(`    ${JSON.stringify(s)}`);
  }
  L.push("");
  L.push("כדי לייבא מתכונים צריך מיפוי מדויק לפי שמות העמודות שלמעלה: קוד המתכון (= קוד המאכל בטבלת המזונות),");
  L.push("קוד הרכיב, והכמות (גרם או אחוז). בלי מיפוי כזה ההתקנה לא מייבאת מתכונים כלל.");
  return L.join("\r\n") + "\r\n";
}

export async function inspectAll() {
  let online = null, onlineError = null;
  try { online = await inspectOnline(); } catch (e) { onlineError = e.message; }
  const local = inspectLocal();
  return { online, onlineError, local, text: reportText(online, onlineError, local) };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("moh-recipes-inspect.mjs")) {
  const outDir = (process.argv.find((a) => a.startsWith("--out=")) ?? "").slice(6) || process.cwd();
  mkdirSync(outDir, { recursive: true });
  const r = await inspectAll();
  writeFileSync(join(outDir, "MOH-RECIPES-STRUCTURE.txt"), "﻿" + r.text);
  writeFileSync(join(outDir, "moh-recipes-structure.json"), JSON.stringify({ online: r.online, onlineError: r.onlineError, local: r.local }, null, 1));
  console.log(r.text);
  console.log(`\nנשמר: ${join(outDir, "MOH-RECIPES-STRUCTURE.txt")}`);
}
