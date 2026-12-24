// Item 1: meal photo → connected assistant (explicit consent) → PENDING proposal. Real local D1, migrations 0001–0019.
import fs from "node:fs";
import path from "node:path";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: D1Database;
const vars: Record<string, string | undefined> = { CONNECT_ENABLED: "true" };
let viewerId: string | null = null;
vi.mock("@/lib/cf", () => ({
  getDb: () => db,
  getEnv: () => ({ DB: db, ...vars }),
  getVar: (n: string) => vars[n],
  getPhotos: () => null,
  runInBackground: async (p: Promise<unknown>) => {
    await p.catch(() => {});
  },
}));
vi.mock("@/lib/session", () => ({ getUserId: async () => viewerId }));
vi.mock("@/lib/viewer", async (orig) => ({
  ...((await orig()) as object),
  getViewer: async () => (viewerId ? { userId: viewerId, tz: "Asia/Jerusalem", locale: "he" } : null),
}));

const S = await import("@/lib/connect/photo-share");
const { createToken } = await import("@/lib/connect/tokens");
const { handleTool } = await import("@/lib/connect/dispatch");
const imageRoute = await import("@/app/api/connect/v1/photos/[id]/route");
const shareRoute = await import("@/app/api/photo-shares/route");
const tokenRoute = await import("@/app/api/connect/manage/tokens/[id]/route");
const { photoConsent } = await import("@/lib/connect/consent-text");

let mf: Miniflare;
const ORIGIN = "https://app.test";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 0xff, 0xd9]);
let seq = 0;
async function user() {
  const id = `usr_ps_${++seq}`;
  await db.prepare(`INSERT INTO users (id, email, password_hash) VALUES (?, ?, 'x')`).bind(id, `${id}@t`).run();
  await db.prepare(`INSERT INTO user_profiles (user_id, onboarding_completed_at, timezone) VALUES (?, datetime('now'), 'Asia/Jerusalem')`).bind(id).run();
  const a = await createToken(db, id, "אודיה", ["read:coach", "read:nutrition", "propose:meal"], 30);
  const b = await createToken(db, id, "אחרת", ["read:coach", "read:nutrition", "propose:meal"], 30);
  const ro = await createToken(db, id, "קריאה בלבד", ["read:nutrition"], 30);
  if (!a.ok || !b.ok || !ro.ok) throw new Error("token");
  return { id, a, b, ro };
}
const base = (tokenId: string) => ({ tokenId, bytes: JPEG, contentType: "image/jpeg", date: "2026-12-24", mealSlot: "lunch", serving: "shared" as const, portion: 0.5 });
const tool = (key: string, name: string, body?: unknown) =>
  handleTool(
    new Request(`${ORIGIN}/api/connect/v1/tools/${name}`, body === undefined ? { headers: { authorization: `Bearer ${key}` } } : { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }),
    name
  );
const image = (key: string | null, id: string) => imageRoute.GET(new Request(`${ORIGIN}/api/connect/v1/photos/${id}`, { headers: key ? { authorization: `Bearer ${key}` } : {} }), { params: { id } });

beforeAll(async () => {
  mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('') } }", d1Databases: ["DB"] });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const dir = path.join(__dirname, "../migrations");
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const stmts = fs.readFileSync(path.join(dir, f), "utf8").split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) await db.prepare(s).run();
  }
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe("consent", () => {
  it("nothing is sent without consent; 'once' sends one photo; 'always' is remembered per connection and can be stopped", async () => {
    const u = await user();
    await expect(S.createShare(db, u.id, { ...base(u.a.id), consent: null })).rejects.toMatchObject({ code: "NO_CONSENT" });
    const once = await S.createShare(db, u.id, { ...base(u.a.id), consent: "once" });
    expect(once).toMatchObject({ status: "waiting", consent: "once", serving: "shared", portion: 0.5 });
    await expect(S.createShare(db, u.id, { ...base(u.a.id), consent: null })).rejects.toMatchObject({ code: "NO_CONSENT" });
    await S.createShare(db, u.id, { ...base(u.a.id), consent: "always" });
    expect((await S.createShare(db, u.id, { ...base(u.a.id), consent: null })).consent).toBe("always");
    // "always" is per connection: the other connection still needs its own consent
    await expect(S.createShare(db, u.id, { ...base(u.b.id), consent: null })).rejects.toMatchObject({ code: "NO_CONSENT" });
    await S.revokeAlways(db, u.id, u.a.id);
    await expect(S.createShare(db, u.id, { ...base(u.a.id), consent: null })).rejects.toMatchObject({ code: "NO_CONSENT" });
  });

  it("only an active connection of THIS user that may propose meals can receive a photo", async () => {
    const u = await user();
    const other = await user();
    await expect(S.createShare(db, u.id, { ...base(u.ro.id), consent: "once" })).rejects.toMatchObject({ code: "NO_TARGET" });
    await expect(S.createShare(db, u.id, { ...base(other.a.id), consent: "once" })).rejects.toMatchObject({ code: "NO_TARGET" });
    await expect(S.createShare(db, u.id, { ...base(u.a.id), contentType: "application/pdf", consent: "once" })).rejects.toMatchObject({ code: "BAD_TYPE" });
    await expect(S.createShare(db, u.id, { ...base(u.a.id), bytes: new Uint8Array(S.SHARE_MAX_BYTES + 1), consent: "once" })).rejects.toMatchObject({ code: "TOO_LARGE" });
  });

  it("the consent sheet carries the approved wording with the connection's name", () => {
    const c = photoConsent("אודיה");
    expect(c.title).toBe("לשלוח תמונות ארוחה גם לאודיה?");
    expect(c.body.join(" ")).toContain("נשמרת רק אחרי שתאשרו אותה");
    expect(c.body.join(" ")).toContain("FitPilot לא יכולה למחוק עותקים שנשמרו שם");
    expect(c.body.join(" ")).toContain("לא מוחק תמונות שכבר נשלחו");
    expect([c.once, c.always, c.no]).toEqual(["כן, לשלוח את התמונה הזו", "לשלוח תמיד (אפשר לשנות בהגדרות)", "לא, רק ב-FitPilot"]);
  });

  it("route: same-origin + session; a request without consent is refused (403)", async () => {
    const u = await user();
    const form = (consent?: string) => {
      const f = new FormData();
      f.append("photo", new Blob([JPEG], { type: "image/jpeg" }), "m.jpg");
      f.append("tokenId", u.a.id);
      f.append("serving", "personal");
      f.append("portion", "1");
      if (consent) f.append("consent", consent);
      return f;
    };
    viewerId = u.id;
    expect((await shareRoute.POST(new Request(`${ORIGIN}/api/photo-shares`, { method: "POST", body: form("once") }))).status).toBe(403); // no Origin
    expect((await shareRoute.POST(new Request(`${ORIGIN}/api/photo-shares`, { method: "POST", headers: { origin: ORIGIN }, body: form() }))).status).toBe(403); // no consent
    const ok = await shareRoute.POST(new Request(`${ORIGIN}/api/photo-shares`, { method: "POST", headers: { origin: ORIGIN }, body: form("once") }));
    expect(ok.status).toBe(201);
    viewerId = null;
  });
});

describe("what the assistant can see and download", () => {
  it("only the connection it was sent to lists it, downloads it, and sees it in the briefing", async () => {
    const u = await user();
    const s = await S.createShare(db, u.id, { ...base(u.a.id), consent: "once" });
    const listA = (await (await tool(u.a.token, "get_photo_shares")).json()) as any;
    expect(listA.data.shares).toEqual([expect.objectContaining({ photoShareId: s.id, date: "2026-12-24", mealSlot: "lunch", serving: "shared", portionEaten: 0.5, imageUrl: `/api/connect/v1/photos/${s.id}` })]);
    expect(((await (await tool(u.b.token, "get_photo_shares")).json()) as any).data.shares).toEqual([]);
    const brief = (await (await tool(u.a.token, "get_briefing")).json()) as any;
    expect(brief.data.photoShares).toEqual({ waiting: 1 });
    const img = await image(u.a.token, s.id);
    expect(img.status).toBe(200);
    expect(img.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(JPEG);
    expect((await image(u.b.token, s.id)).status).toBe(404);
    expect((await image(null, s.id)).status).toBe(401);
  });

  it("after 48 hours the photo is gone (bytes dropped)", async () => {
    const u = await user();
    const s = await S.createShare(db, u.id, { ...base(u.a.id), consent: "once" }, new Date(Date.now() - 49 * 3600_000));
    expect((await image(u.a.token, s.id)).status).toBe(404);
    const row = await db.prepare(`SELECT status, image IS NULL AS gone FROM photo_shares WHERE id = ?`).bind(s.id).first<any>();
    expect(row).toEqual({ status: "expired", gone: 1 });
  });

  it("disconnecting the assistant cancels its waiting photos and drops the bytes", async () => {
    const u = await user();
    const s = await S.createShare(db, u.id, { ...base(u.a.id), consent: "once" });
    viewerId = u.id;
    expect((await tokenRoute.DELETE(new Request(`${ORIGIN}/x`, { method: "DELETE", headers: { origin: ORIGIN } }), { params: { id: u.a.id } })).status).toBe(200);
    viewerId = null;
    expect(await db.prepare(`SELECT status, image IS NULL AS gone FROM photo_shares WHERE id = ?`).bind(s.id).first<any>()).toEqual({ status: "cancelled", gone: 1 });
  });
});

describe("the answer is always a pending proposal, on the photo's day and meal, for the eaten portion", () => {
  it("photoShareId → pending even with confirmedInChat; scaled by ½; share answered and bytes dropped; a second answer is refused", async () => {
    const u = await user();
    const s = await S.createShare(db, u.id, { ...base(u.a.id), date: "2026-12-23", mealSlot: "dinner", consent: "once" });
    const body = {
      clientRequestId: "photo-answer-0001",
      photoShareId: s.id,
      mealSlot: "breakfast",
      date: "2026-12-24",
      confirmedInChat: true,
      items: [{ name: "פיצה משפחתית", grams: 800, origin: "photo_estimate", confidence: "HIGH", manual: { calories: 2000, protein: 80, carbs: 240, fat: 70 } }],
    };
    const r = (await (await tool(u.a.token, "propose_meal", body)).json()) as any;
    expect(r.approvalRequired).toBe(true);
    expect(r.proposal).toMatchObject({ status: "pending", saved: false, preview: { date: "2026-12-23", mealSlot: "dinner", photoShare: { serving: "shared", portion: 0.5 } } });
    expect(r.proposal.preview.items[0]).toMatchObject({ grams: 400, calories: 1000 });
    expect(await db.prepare(`SELECT status, proposal_id, image IS NULL AS gone FROM photo_shares WHERE id = ?`).bind(s.id).first<any>()).toEqual({ status: "answered", proposal_id: r.proposal.proposalId, gone: 1 });
    const again = await tool(u.a.token, "propose_meal", { ...body, clientRequestId: "photo-answer-0002" });
    expect(again.status).toBe(422);
    expect((await db.prepare(`SELECT COUNT(*) n FROM meals WHERE user_id = ?`).bind(u.id).first<any>()).n).toBe(0);
  });

  it("another connection cannot answer a photo that was not sent to it", async () => {
    const u = await user();
    const s = await S.createShare(db, u.id, { ...base(u.a.id), consent: "once" });
    const r = await tool(u.b.token, "propose_meal", { clientRequestId: "photo-other-0001", photoShareId: s.id, items: [{ name: "x", grams: 100, origin: "photo_estimate", manual: { calories: 100, protein: 1, carbs: 1, fat: 1 } }] });
    expect(r.status).toBe(422);
    expect((await db.prepare(`SELECT status FROM photo_shares WHERE id = ?`).bind(s.id).first<any>()).status).toBe("waiting");
  });

  it("scaleItems keeps whole portions untouched and scales grams + manual totals for a third", () => {
    const items = [{ name: "a", grams: 300, manual: { calories: 600, protein: 30, carbs: 60, fat: 21 } }];
    expect(S.scaleItems(items, 1)).toBe(items);
    expect(S.scaleItems(items, 1 / 3)[0]).toMatchObject({ grams: 100, manual: { calories: 200, protein: 10, carbs: 20, fat: 7 } });
  });
});
