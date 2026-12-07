// WhatsApp-style coach chat: server-rendered markup (what the phone shows on first paint).
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }) }));
vi.mock("@/components/ui/Toast", () => ({ toast: () => {} }));
const { default: ChatThread, dayLabel, actionOf } = await import("@/components/coach/ChatThread");

const now = new Date();
const iso = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000).toISOString();
const msg = (id: string, role: "user" | "coach", body: string, minAgo: number, extra: Record<string, unknown> = {}) =>
  ({ id, role, kind: role === "coach" ? "nudge" : "chat", body, data_json: null, read_at: iso(minAgo), created_at: iso(minAgo), ...extra }) as never;

describe("coach chat (WhatsApp style)", () => {
  const messages = [
    msg("m1", "coach", "בוקר טוב! היום יום אימון.", 60 * 26, {}),
    msg("m2", "user", "מה לאכול לפני האימון?", 60 * 25),
    msg("m3", "coach", "בננה ויוגורט, שעה לפני.", 60 * 25 - 1),
    msg("m4", "coach", "נשארו 40 ג׳ חלבון להיום.\nאפשר להשלים בארוחת ערב.", 30, { read_at: null, data_json: JSON.stringify({ url: "/nutrition" }) }),
    msg("m5", "coach", "קישור חיצוני לא הופך לכפתור", 20, { read_at: null, data_json: JSON.stringify({ url: "https://evil.example" }) }),
  ];
  const html = renderToStaticMarkup(createElement(ChatThread, { lang: "he", initial: messages, assistant: [] }));

  it("separates days (yesterday / today)", () => {
    const seps = html.match(/data-testid="day-separator"/g) ?? [];
    expect(seps.length).toBe(2);
    expect(html).toContain("אתמול");
    expect(html).toContain("היום");
  });
  it("marks where the new messages start, with a count", () => {
    expect(html).toContain('data-testid="unread-divider"');
    expect(html).toContain("2 הודעות חדשות");
    expect(html.indexOf("unread-divider")).toBeLessThan(html.indexOf("נשארו 40"));
  });
  it("every bubble has a time; the user's bubble shows the coach replied (✓✓)", () => {
    expect((html.match(/\d{2}:\d{2}/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(html).toContain('aria-label="המאמן ענה"');
  });
  it("only internal links become an 'Open' button", () => {
    expect((html.match(/data-testid="coach-action"/g) ?? []).length).toBe(1);
    expect(html).toContain('href="/nutrition"');
    expect(html).not.toContain("evil.example\"");
    expect(actionOf(msg("x", "coach", "", 1, { data_json: JSON.stringify({ url: "//evil.example" }) }))).toBeNull();
  });
  it("labels days in Hebrew", () => {
    const d = new Date(2026, 11, 7, 12);
    expect(dayLabel(new Date(2026, 11, 7, 8).toISOString(), "he", d)).toBe("היום");
    expect(dayLabel(new Date(2026, 11, 6, 8).toISOString(), "he", d)).toBe("אתמול");
  });
  it("writes a preview page for the phone screenshot", () => {
    fs.mkdirSync("/tmp/chatprev", { recursive: true });
    fs.writeFileSync("/tmp/chatprev/body.html", html);
  });
});
