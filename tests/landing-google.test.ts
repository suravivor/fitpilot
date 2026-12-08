// Landing page: "המשך עם Google" appears exactly when Google is configured, whatever content was published.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const { default: LandingView } = await import("@/components/landing/LandingView");
const { DEFAULT_LANDING } = await import("@/lib/landing/schema");

describe("landing page and Google sign-up", () => {
  it("shows the Google button (to sign-up) when Google is configured", () => {
    const html = renderToStaticMarkup(createElement(LandingView, { content: DEFAULT_LANDING, google: true }));
    expect(html).toContain('data-testid="landing-google"');
    expect(html).toContain('href="/api/oauth/google/start?mode=signup"');
    expect(html).toContain("המשך עם Google");
    expect(html).toContain("פתיחת חשבון"); // the e-mail sign-up stays
  });
  it("no Google button when Google is not configured (no dead button)", () => {
    const html = renderToStaticMarkup(createElement(LandingView, { content: DEFAULT_LANDING, google: false }));
    expect(html).not.toContain("landing-google");
    expect(html).not.toContain("/api/oauth/google");
  });
  it("the default 'how to start' step mentions Google", () => {
    expect(JSON.stringify(DEFAULT_LANDING.steps)).toContain("Google");
  });
});
