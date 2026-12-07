// Landing page content model (/welcome), edited by the owner in /admin/landing.
// Content is plain text only: it is rendered as React text nodes (never as HTML),
// and the schema additionally rejects angle brackets so markup cannot even be stored.
// Links are limited to internal paths, in-page anchors, https URLs and mailto.
import { z } from "zod";

export const CONTENT_KEY = "landing";
export const FEATURE_STATUSES = ["available", "early", "dev"] as const;
export type FeatureStatus = (typeof FEATURE_STATUSES)[number];
export const STATUS_LABEL: Record<FeatureStatus, string> = { available: "זמינה", early: "גישה מוקדמת", dev: "בפיתוח" };

export const SECTION_KEYS = ["notice", "hero", "features", "unique", "instinct", "steps", "faq", "trust"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export const SECTION_LABEL: Record<SectionKey, string> = {
  notice: "הודעה מיוחדת",
  hero: "אזור פתיחה",
  features: "מה FitPilot נותנת",
  unique: "מה מיוחד ב-FitPilot",
  instinct: "שילוב Instinct",
  steps: "איך מתחילים",
  faq: "שאלות ותשובות",
  trust: "אמינות והבהרות",
};

/** Internal path (/x, not //x), #anchor, https URL or mailto. Never javascript:, data:, http: or protocol-relative. */
export function isSafeHref(href: string): boolean {
  const h = href.trim();
  if (!h || h.length > 300 || /[\s\\<>"'`]/.test(h) || /[\u0000-\u001f\u007f]/.test(h)) return false;
  if (h.startsWith("#")) return /^#[A-Za-z0-9_-]{1,60}$/.test(h);
  if (h.startsWith("/")) {
    let d = h;
    try {
      d = decodeURIComponent(h);
    } catch {
      return false;
    }
    return !d.startsWith("//") && !d.startsWith("/\\") && !/[\u0000-\u001f\\]/.test(d);
  }
  if (/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(h)) return true;
  try {
    const u = new URL(h);
    return u.protocol === "https:" && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

const NO_MARKUP = /[<>]/;
const text = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim())
    .refine((s) => !NO_MARKUP.test(s), { message: "NO_MARKUP" });
const id = z.string().regex(/^[a-z0-9_-]{1,40}$/);
const link = z.object({ label: text(40), href: z.string().max(300).refine(isSafeHref, { message: "UNSAFE_LINK" }) });

export const landingSchema = z.object({
  order: z.array(z.enum(SECTION_KEYS)).max(SECTION_KEYS.length),
  notice: z.object({ visible: z.boolean(), text: text(240), link: link.nullable() }),
  hero: z.object({
    visible: z.boolean(),
    title: text(80),
    subtitle: text(240),
    intro: text(400),
    primaryCta: link,
    secondaryCta: link.nullable(),
  }),
  features: z.object({
    visible: z.boolean(),
    title: text(80),
    items: z.array(z.object({ id, icon: z.string().max(20), title: text(60), text: text(240), status: z.enum(FEATURE_STATUSES) })).max(16),
  }),
  unique: z.object({ visible: z.boolean(), title: text(80), items: z.array(z.object({ id, title: text(60), text: text(240) })).max(8) }),
  instinct: z.object({
    visible: z.boolean(),
    status: z.enum(FEATURE_STATUSES),
    title: text(100),
    paragraphs: z.array(text(400)).max(6),
    cta: link.nullable(),
  }),
  steps: z.object({ visible: z.boolean(), title: text(80), items: z.array(z.object({ id, title: text(60), text: text(240) })).max(8) }),
  faq: z.object({ visible: z.boolean(), title: text(80), items: z.array(z.object({ id, q: text(160), a: text(600) })).max(20) }),
  trust: z.object({ visible: z.boolean(), title: text(80), items: z.array(text(240)).max(8) }),
  footer: z.object({ lines: z.array(text(240)).max(6) }),
});
export type LandingContent = z.output<typeof landingSchema>;

export const ICONS = ["coach", "food", "protein", "workout", "today", "camera", "bell", "chart"] as const;

export const DEFAULT_LANDING: LandingContent = {
  order: [...SECTION_KEYS],
  notice: { visible: false, text: "", link: null },
  hero: {
    visible: true,
    title: "המאמן האישי שלך לכושר ולתזונה",
    subtitle: "FitPilot מלווה אותך לאורך היום, מחברת בין אימונים, תזונה, התקדמות והרגלים, ואומרת לך מה הצעד הבא.",
    intro: "ההמלצות מבוססות על הנתונים שלך ועל מה שקורה בפועל: מה אכלת, איך התאמנת, איך ישנת וכמה זמן נשאר עד סוף היום.",
    primaryCta: { label: "פתיחת חשבון", href: "/signup" },
    secondaryCta: { label: "כבר יש לי חשבון", href: "/login" },
  },
  features: {
    visible: true,
    title: "מה FitPilot נותנת לך",
    items: [
      { id: "coach", icon: "coach", title: "מאמן אישי חכם", text: "שיחה עם מאמן שמכיר את הארוחות, האימונים והמשקל שלך, ועונה לפי מה שקרה אצלך השבוע.", status: "available" },
      { id: "food", icon: "food", title: "מעקב תזונה וקלוריות", text: "רישום בתיאור חופשי, חיפוש מזון, סריקת ברקוד או הוספה מהירה. יעד יומי שמחושב בשבילך.", status: "available" },
      { id: "protein", icon: "protein", title: "חלבון ומאקרו", text: "כמה חלבון נשאר להיום ואיך הוא מתחלק בין הארוחות. פחמימות ושומן במבט אחד.", status: "available" },
      { id: "workout", icon: "workout", title: "תוכניות אימון והתקדמות", text: "תוכניות מוכנות, המשקלים מהפעם הקודמת, המלצה מתי להעלות משקל ומגמת משקל מוחלקת.", status: "available" },
      { id: "today", icon: "today", title: "התאמה למצב היומי", text: "דיווח קצר על שינה ואנרגיה משפיע על ההמלצה לאימון, והצעה לארוחה הבאה לפי מה שנשאר.", status: "available" },
      { id: "camera", icon: "camera", title: "תיעוד ארוחה בצילום", text: "מצלמים את הצלחת ומקבלים הערכה של המזונות והכמויות, שאפשר לתקן לפני השמירה.", status: "available" },
      { id: "bell", icon: "bell", title: "ליווי לאורך היום", text: "סיכום בוקר, תזכורות מים ושקילה והתראות בשעות שבחרת, עם שעות שקטות. בכפוף לתמיכת המכשיר.", status: "available" },
    ],
  },
  unique: {
    visible: true,
    title: "מה מיוחד ב-FitPilot",
    items: [
      { id: "together", title: "כושר ותזונה במקום אחד", text: "האימון של היום משפיע על היעד, והארוחות משפיעות על ההמלצה. לא שתי אפליקציות שלא מדברות זו עם זו." },
      { id: "personal", title: "מותאם לנתונים שלך", text: "היעדים מחושבים מהגוף, מהמטרה ומהקצב שלך, ומתעדכנים בבדיקה השבועית." },
      { id: "chat", title: "מדברים עם המאמן", text: "שואלים בשפה פשוטה ומקבלים תשובה שמבוססת על מה שרשמת, לא על עצות כלליות." },
      { id: "less-typing", title: "פחות הקלדה, יותר ליווי", text: "תיאור חופשי, צילום, ארוחות שמורות ומתכונים. הרישום לוקח שניות, והזמן הולך לאימון." },
    ],
  },
  instinct: {
    visible: true,
    status: "early",
    title: "רוצים ליווי גם ב-WhatsApp? אפשר לחבר את Instinct",
    paragraphs: [
      "המאמן של FitPilot עובד במלואו לבד. מי שמשתמש ב-Instinct יכול לחבר אותה ולשאול בוואטסאפ כמה חלבון נשאר, מה האימון הבא או איך עבר השבוע, ולקבל תשובה לפי הנתונים האמיתיים שלו.",
      "Instinct יכולה להציע רישומים ותיקונים, וכל שינוי נשמר רק אחרי שאישרתם אותו בתוך FitPilot.",
      "המאמן ו-Instinct עובדים כצוות: הם משתפים מידע מובנה, כדי שלא תקבלו את אותה תזכורת פעמיים.",
      "החיבור לוקח כשתי דקות: שומרים מפתח אחד ב-Vault של Instinct, והשאר קורה לבד. אפשר לבטל אותו בכל רגע.",
    ],
    cta: { label: "איך מחברים", href: "/connect" },
  },
  steps: {
    visible: true,
    title: "איך מתחילים",
    items: [
      { id: "signup", title: "פותחים חשבון", text: "עם Google בלחיצה אחת, או אימייל וסיסמה. בלי כרטיס אשראי." },
      { id: "goals", title: "מגדירים מטרה", text: "מטרה, גובה, משקל וכמה ימים בשבוע מתאמנים. מזה נבנים היעדים שלך." },
      { id: "use", title: "מתעדים ומתאמנים עם המאמן", text: "ארוחה בכמה שניות, אימון בלחיצה, ופעם בשבוע בודקים יחד אם הקצב נכון." },
      { id: "instinct", title: "ואם רוצים, מחברים את Instinct", text: "אפשרות נוספת למי שרוצה ליווי גם בוואטסאפ." },
    ],
  },
  faq: {
    visible: true,
    title: "שאלות ותשובות",
    items: [
      { id: "need-instinct", q: "צריך את Instinct כדי להשתמש ב-FitPilot?", a: "לא. המאמן, המעקב וההתראות עובדים במלואם בלי שום חיבור. Instinct היא תוספת למי שרוצה." },
      { id: "data", q: "מה קורה עם הנתונים שלי?", a: "הנתונים נשמרים בחשבון שלך. עוזרת חיצונית מקבלת גישה רק אחרי שחיברתם אותה בעצמכם, ואפשר לבטל את החיבור בכל רגע." },
      { id: "photo", q: "כמה מדויקת הערכה מצילום?", a: "זו הערכה. אפשר לתקן כמויות לפני השמירה, והאפליקציה מסמנת אילו רישומים מבוססים על הערכה." },
      { id: "outside", q: "אפשר לרשום אימון שעשיתי מחוץ לאפליקציה?", a: "כן. מסמנים אימון שבוצע, עם שם ומשך, גם בלי לפרט סטים." },
    ],
  },
  trust: {
    visible: true,
    title: "חשוב לדעת",
    items: [
      "FitPilot היא מערכת עצמאית של מפתח פרטי.",
      "FitPilot אינה שותפה רשמית של Instinct ואינה מוצר מאושר על ידה.",
      "המלצות המאמן אינן תחליף לייעוץ רפואי או תזונתי מקצועי.",
    ],
  },
  footer: { lines: ["FitPilot · מאמן כושר ותזונה אישי"] },
};

/**
 * Validated content, falling back field by field to the defaults: a missing or
 * invalid section never empties the page. Unknown/duplicate section keys are dropped,
 * and sections missing from `order` are appended so a new section is never lost.
 */
export function normalizeLanding(raw: unknown): LandingContent {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const shape = landingSchema.shape;
  const out = { ...DEFAULT_LANDING } as Record<string, unknown>;
  for (const k of Object.keys(shape) as (keyof typeof shape)[]) {
    if (k === "order") continue;
    const p = shape[k].safeParse(src[k]);
    if (p.success) out[k] = p.data;
  }
  const o = z.array(z.string()).safeParse(src.order);
  const seen = new Set<SectionKey>();
  for (const s of o.success ? o.data : []) if ((SECTION_KEYS as readonly string[]).includes(s)) seen.add(s as SectionKey);
  for (const s of SECTION_KEYS) seen.add(s);
  out.order = [...seen];
  return out as LandingContent;
}

/** What visitors see: hidden sections and features marked "in development" are left out. */
export function publicView(c: LandingContent) {
  return {
    ...c,
    features: { ...c.features, items: c.features.items.filter((i) => i.status !== "dev") },
    sections: c.order.filter((k) => {
      if (!c[k].visible) return false;
      if (k === "notice") return !!c.notice.text;
      if (k === "instinct") return c.instinct.status !== "dev";
      if (k === "features") return c.features.items.some((i) => i.status !== "dev");
      return true;
    }),
  };
}
