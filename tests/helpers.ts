import fs from "node:fs";
import path from "node:path";
import type { FoodRef } from "@/lib/food/calc";

/** Reference foods parsed from the real seed migration (so tests match production data). */
export function seedFoods(): FoodRef[] {
  const sql = fs.readFileSync(path.join(__dirname, "../migrations/0006_seed_food_reference.sql"), "utf8");
  const out: FoodRef[] = [];
  const re = /VALUES \('([^']+)', NULL, '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', '([^']*)', 'g', ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+|NULL), ([\d.]+|NULL), (NULL|'(?:[^']|'')*')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) {
    out.push({
      id: m[1],
      user_id: null,
      name: m[2].replace(/''/g, "'"),
      name_en: m[3],
      aliases: m[4].replace(/''/g, "'"),
      category: m[5],
      calories_per_100: +m[6],
      protein_per_100: +m[7],
      carbs_per_100: +m[8],
      fat_per_100: +m[9],
      serving_g: m[11] === "NULL" ? null : +m[11],
      serving_label: m[12] === "NULL" ? null : m[12].slice(1, -1),
      source: "GENERIC_REF",
      verified: 0,
    });
  }
  return out;
}
