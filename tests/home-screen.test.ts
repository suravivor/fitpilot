// Item 4 — home screen: greeting by local time of day, tasks never ticked before they're done, the coach badge
// counts only real unread messages, and the main action is docked (never floats over content).
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "@/lib/coach/snapshot";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/" }));
const { greetingText } = await import("@/lib/greeting");
const { dailyPlan } = await import("@/lib/coach/rules");
const { unreadCount, addMessage } = await import("@/lib/repo/coach");
const { markDelivered } = await import("@/lib/coach/claims");
const { default: AppShell } = await import("@/components/AppShell");

describe("greeting matches the local time of day", () => {
  it.each([
    [3 * 60, "לילה טוב"],
    [8 * 60, "בוקר טוב"],
    [13 * 60, "צהריים טובים"],
    [16 * 60 + 30, "אחר צהריים טובים"],
    [19 * 60, "ערב טוב"],
    [23 * 60 + 30, "לילה טוב"],
  ])("%i min after local midnight → %s", (m, want) => {
    expect(greetingText(m, "דנה", "he")).toBe(`${want} דנה`);
  });
  it("the device recomputes it from its own clock (a traveller whose profile is in another time zone)", () => {
    const src = fs.readFileSync(path.join(__dirname, "../src/components/home/Greeting.tsx"), "utf8");
    expect(src).toContain("d.getHours() * 60 + d.getMinutes()");
    expect(fs.readFileSync(path.join(__dirname, "../src/app/page.tsx"), "utf8")).toContain("<Greeting initial={plan.greeting}");
  });
});

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    userId: "u", locale: "he", tz: "Asia/Jerusalem", name: null, now: new Date("2026-12-19T07:00:00Z"), today: "2026-12-19", minutes: 9 * 60, weekday: 6,
    goal: null, target: { calories_kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60 } as Snapshot["target"],
    todayTotals: { calories: 0, protein: 0, carbs: 0, fat: 0 }, todayMeals: 0, lastMealMinutesAgo: null, days14: [], loggedDays7: 0, avgProtein7: null, avgCalories7: null, weights: [],
    trend: { latest: 75, trend: 75, kgPerWeek: null, lastWeighIn: "2026-12-19", daysSinceWeighIn: 0, baselineOnlyToday: true },
    plan: null, nextDay: null, trainingDaysPerWeek: 3, workoutsThisWeek: 0, workoutToday: false, lastWorkoutDate: null, workoutDates: [], consecutiveTrainingDays: 0, habitsToday: null, waterGoalMl: 2500,
    settings: { morning_time: "08:00", evening_time: "21:00" } as Snapshot["settings"], commitments: [], memory: [], profile: {} as Snapshot["profile"],
    ...over,
  } as Snapshot;
}
const task = (s: Snapshot, kind: string) => dailyPlan(s, {} as never).tasks.find((t) => t.kind === kind);

describe("tasks are never ticked before they are actually done", () => {
  it("first day: the onboarding weight is not a weigh-in → no ticked 'morning weigh-in'", () => {
    expect(task(snap(), "weigh")).toBeUndefined();
  });
  it("a real weigh-in today ticks it", () => {
    expect(task(snap({ trend: { latest: 75, trend: 75, kgPerWeek: null, lastWeighIn: "2026-12-19", daysSinceWeighIn: 0, baselineOnlyToday: false } }), "weigh")?.done).toBe(true);
  });
  it("one big meal does not tick 'log today's meals'; two that cover most calories, or three meals, do", () => {
    expect(task(snap({ todayMeals: 1, todayTotals: { calories: 1800, protein: 60, carbs: 1, fat: 1 } }), "log")?.done).toBe(false);
    expect(task(snap({ todayMeals: 2, todayTotals: { calories: 1700, protein: 60, carbs: 1, fat: 1 } }), "log")?.done).toBe(true);
    expect(task(snap({ todayMeals: 3, todayTotals: { calories: 900, protein: 60, carbs: 1, fat: 1 } }), "log")?.done).toBe(true);
  });
  it("a fresh morning has nothing ticked", () => {
    expect(dailyPlan(snap(), {} as never).tasks.filter((t) => t.done)).toEqual([]);
  });
});

let mf: Miniflare;
let db: D1Database;
beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const f of fs.readdirSync(path.join(__dirname, "../migrations")).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(__dirname, "../migrations", f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES ('u_badge', 'b@test', 'x')`).run();
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe("coach badge = real unread coach messages", () => {
  it("counts unopened coach messages; not chat replies the user saw live; not what the assistant already delivered", async () => {
    await addMessage(db, "u_badge", { role: "coach", kind: "nudge", body: "a\nb", dedupeKey: "protein:2026-12-19" });
    await addMessage(db, "u_badge", { role: "coach", kind: "nudge", body: "c\nd", dedupeKey: "workout:2026-12-19" });
    await addMessage(db, "u_badge", { role: "coach", kind: "chat", body: "reply", dedupeKey: "chat-reply:x1", read: true });
    expect(await unreadCount(db, "u_badge")).toBe(2);
    await markDelivered(db, "u_badge", "workout:2026-12-19", "assistant", new Date()); // delivered on WhatsApp
    expect(await unreadCount(db, "u_badge")).toBe(1);
  });
  it("navigating back never shows a cached (stale) badge", () => {
    expect(fs.readFileSync(path.join(__dirname, "../next.config.mjs"), "utf8")).toMatch(/staleTimes:\s*\{\s*dynamic:\s*0\s*\}/);
  });
  it("the badge shows the count and disappears at zero", () => {
    const withN = renderToStaticMarkup(createElement(AppShell, { lang: "he", active: "home", unread: 3, children: "x" }));
    const none = renderToStaticMarkup(createElement(AppShell, { lang: "he", active: "home", unread: 0, children: "x" }));
    expect(withN).toContain('data-testid="coach-unread-badge"');
    expect(withN).toContain("3 הודעות חדשות מהמאמן");
    expect(none).not.toContain("coach-unread-badge");
  });
});

describe("the meal-photo action never floats over content", () => {
  const html = renderToStaticMarkup(createElement(AppShell, { lang: "he", active: "home", unread: 0, fab: { href: "/log/photo", label: "צלם ארוחה", icon: "camera" }, children: "x" }));
  it("is docked inside the bottom bar (no fixed pill of its own)", () => {
    const fab = html.match(/<a[^>]*data-testid="fab"[^>]*>/)?.[0] ?? "";
    expect(fab).not.toContain("fixed");
    const bar = html.indexOf('data-testid="bottom-bar"');
    expect(bar).toBeGreaterThan(-1);
    expect(html.indexOf('data-testid="fab"')).toBeGreaterThan(bar);
    expect(html.indexOf('data-testid="fab"')).toBeLessThan(html.indexOf("<nav"));
  });
  it("the page's bottom padding clears the whole bar (action row + tabs) on phones and wide screens", () => {
    expect(html).toMatch(/data-testid="app-main"[^>]*pb-\[calc\(184px\+env\(safe-area-inset-bottom\)\)\]/);
  });
});
