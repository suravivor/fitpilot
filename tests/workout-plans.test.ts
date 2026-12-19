// Item 7 — the A/B/C/D plan is back WITHOUT removing Upper/Lower: both are offered, both can be created and
// selected, switching keeps the other plan, and no template exercise is silently dropped. Real D1, all migrations.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLAN_TEMPLATES, templateByKey } from "@/lib/training/templates";
import { createPlanFromTemplate, setActivePlan } from "@/lib/repo/workouts";

let mf: Miniflare;
let db: D1Database;
beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const f of fs.readdirSync(path.join(__dirname, "../migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(__dirname, "../migrations", f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('u_plan', 'p@test', 'x')`).run();
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe("A/B/C/D and Upper/Lower are both available", () => {
  it("both templates are in the catalogue, each with 4 days; A/B/C/D days are A, B, C, D", () => {
    const ul = templateByKey("upper_lower_4");
    const abcd = templateByKey("abcd_4");
    expect(ul?.days).toHaveLength(4);
    expect(abcd?.days).toHaveLength(4);
    expect(abcd!.days.map((d) => d.name.he[0])).toEqual(["A", "B", "C", "D"]);
    expect(abcd!.days.map((d) => d.name.he)).toEqual(["A · חזה ויד אחורית", "B · גב ויד קדמית", "C · רגליים", "D · כתפיים ובטן"]);
  });
  it("every exercise of every template exists in the global library (nothing is silently skipped)", async () => {
    const { results } = await db.prepare(`SELECT id FROM exercises WHERE user_id IS NULL`).all<{ id: string }>();
    const lib = new Set((results ?? []).map((r) => r.id));
    for (const t of PLAN_TEMPLATES) for (const d of t.days) for (const e of d.exercises) expect(lib.has(e.exerciseId), `${t.key}: ${e.exerciseId}`).toBe(true);
  });
  it("a user can create both, select either, and switching keeps the other plan", async () => {
    const ul = await createPlanFromTemplate(db, "u_plan", "upper_lower_4", "he");
    const abcd = await createPlanFromTemplate(db, "u_plan", "abcd_4", "he");
    expect(ul).toBeTruthy();
    expect(abcd).toBeTruthy();
    const plans = async () => (await db.prepare(`SELECT template_key, is_active FROM workout_plans WHERE user_id = 'u_plan' ORDER BY template_key`).all<{ template_key: string; is_active: number }>()).results ?? [];
    expect(await plans()).toEqual([{ template_key: "abcd_4", is_active: 1 }, { template_key: "upper_lower_4", is_active: 0 }]);
    const ulId = (await db.prepare(`SELECT id FROM workout_plans WHERE user_id = 'u_plan' AND template_key = 'upper_lower_4'`).first<{ id: string }>())!.id;
    expect(await setActivePlan(db, "u_plan", ulId)).toBe(true);
    expect(await plans()).toEqual([{ template_key: "abcd_4", is_active: 0 }, { template_key: "upper_lower_4", is_active: 1 }]);
    // The A/B/C/D plan got all its exercises (6 + 6 + 6 + 7).
    const n = await db
      .prepare(`SELECT COUNT(*) AS n FROM workout_plan_exercises x JOIN workout_plan_days d ON d.id = x.plan_day_id JOIN workout_plans p ON p.id = d.plan_id WHERE p.user_id = 'u_plan' AND p.template_key = 'abcd_4'`)
      .first<{ n: number }>();
    expect(n?.n).toBe(25);
  });
});
