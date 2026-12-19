// Item 3 — onboarding UX, on the server-rendered markup (first paint): visible step numbers on every step,
// defaults labelled as defaults, required/optional on every field, the calorie adjuster explained,
// the wide-screen layout, and the Hebrew password hint with its spaces.
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }) }));
vi.mock("next-auth/react", () => ({ signIn: async () => ({}) }));
vi.mock("@/components/ui/Toast", () => ({ toast: () => {} }));
const { default: OnboardingFlow, CalorieExplainer } = await import("@/components/onboarding/OnboardingFlow");
const { default: AuthForm } = await import("@/components/auth/AuthForm");

const plan = { calories: 1900, protein: 140, carbs: 190, fat: 63, steps: [{ he: "קצב חילוף חומרים", en: "BMR" }] };
const render = (step: number, goal?: "weight_loss") => renderToStaticMarkup(createElement(OnboardingFlow, { lang: "he", initialName: "", initial: { step, goal, plan } }));
/** What a person (or any text extractor) reads: tags and React's comment markers removed. */
const text = (html: string) => html.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&quot;/g, "\"").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const count = (html: string, id: string) => (html.match(new RegExp(`data-testid="${id}"`, "g")) ?? []).length;

describe("onboarding: step numbers, required/optional, defaults", () => {
  it("every step shows 'step X of 8' in visible text", () => {
    for (let i = 0; i < 8; i++) expect(text(render(i, "weight_loss"))).toContain(`שלב ${i + 1} מתוך 8`);
  });
  it("each field is marked required or optional", () => {
    expect(count(render(0), "tag-optional")).toBe(1); // name
    expect(count(render(1), "tag-required")).toBe(1); // goal
    const basics = render(2, "weight_loss");
    expect(count(basics, "tag-required")).toBe(3); // age, height, weight
    expect(count(basics, "tag-optional")).toBe(1); // goal weight
    expect(count(render(3), "tag-optional")).toBe(1); // sex
    expect(count(render(4), "tag-required")).toBe(1); // activity
    expect(count(render(5), "tag-required")).toBe(2); // days, place
    expect(count(render(6), "tag-optional")).toBe(2); // preferences, allergies (allergies used to be unmarked)
  });
  it("pre-filled / pre-selected values are visibly labelled as defaults until the user sets them", () => {
    expect(count(render(2, "weight_loss"), "default-hint")).toBe(3); // age 30, height 170, weight 75
    expect(text(render(2, "weight_loss"))).toContain("ערך התחלתי לדוגמה");
    expect(count(render(3), "default-hint")).toBe(1); // "prefer not to say"
    expect(count(render(4), "default-hint")).toBe(1); // "light"
    expect(count(render(5), "default-hint")).toBe(2); // 3 days, gym
    expect(text(render(1))).toContain("אין בחירה מראש"); // goal: nothing pre-selected
  });
});

describe("onboarding: the calorie adjuster is explained", () => {
  it("says what −/+ do, what it affects, and what 'recommended' means", () => {
    const t = text(render(7, "weight_loss"));
    expect(t).toContain("מה עושים הכפתורים − / +");
    expect(t).toContain("המספר המומלץ (1900 קלוריות ביום) חושב מהנתונים שלך");
    expect(t).toContain("ב-50 קלוריות");
    expect(t).toContain("המאמן ימדוד מולו כל יום");
    expect(t).toContain("כרגע: המומלץ, בלי שינוי");
  });
  it("a change shows its size vs recommended and a rough weekly effect, with a way back", () => {
    const t = text(renderToStaticMarkup(createElement(CalorieExplainer, { lang: "he", plan, edit: { ...plan, calories: 1700, carbs: 140 }, onReset: () => {} })));
    expect(t).toContain("−200 קלוריות ביום מהמומלץ");
    expect(t).toContain('בערך 0.18 ק"ג בשבוע יותר ירידה');
    expect(t).toContain("הערכה גסה");
    expect(t).toContain("חזרה לערכים המומלצים");
  });
  it("warns when protein/carbs/fat no longer add up to the calories", () => {
    const html = renderToStaticMarkup(createElement(CalorieExplainer, { lang: "he", plan, edit: { ...plan, calories: 2600 }, onReset: () => {} }));
    expect(count(html, "macro-mismatch")).toBe(1);
  });
});

describe("onboarding: wide screens", () => {
  it("uses a wider centred card and keeps the button right under the content (no flex gap)", () => {
    const html = render(4);
    expect(html).toContain("md:max-w-[680px]");
    expect(html).toContain("md:justify-center");
    expect(html).toContain("md:flex-none");
    expect(html).toContain("md:grid-cols-2");
  });
});

describe("sign-up: the Hebrew password hint keeps its spaces", () => {
  it("reads 'לפחות 8 תווים' — one text node, so no extractor can glue it into 'לפחות8תווים'", () => {
    const html = renderToStaticMarkup(createElement(AuthForm, { mode: "signup" }));
    const hint = html.match(/data-testid="password-hint"[^>]*>([^<]*)</)?.[1];
    expect(hint).toBe("לפחות 8 תווים");
    expect(text(html)).not.toContain("לפחות8");
  });
});
