// Scopes an assistant key can hold. There are deliberately NO scopes for deleting entries,
// changing dates, targets, plans, profile, settings or permissions. Every "propose:*" scope
// only creates a proposal that the user must approve inside FitPilot (PRD v1.2, part 3).
export const READ_SCOPES = [
  "read:profile",
  "read:today",
  "read:nutrition",
  "read:body",
  "read:training",
  "read:habits",
  "read:coach",
  "read:proposals",
] as const;
export const PROPOSE_SCOPES = ["propose:meal", "propose:water", "propose:weight", "propose:workout", "propose:edit", "propose:context"] as const;
// Coordination only: the assistant records that it already delivered a reminder (e.g. on
// WhatsApp) so the coach does not repeat it. Writes to the activity log, never to user data.
export const REPORT_SCOPES = ["report:delivery"] as const;
export const ALL_SCOPES = [...READ_SCOPES, ...PROPOSE_SCOPES, ...REPORT_SCOPES] as const;
/** The only permissions an existing connection can gain through "הוספת ההרשאות" (PRD v1.2). */
export const UPGRADE_SCOPES = ["propose:edit", "propose:context", "report:delivery"] as const;
export type Scope = (typeof ALL_SCOPES)[number];
/**
 * One-click connection default = the minimum an assistant needs to be useful: read, propose NEW entries
 * (each one waits for the user's approval in the app), and delivery coordination (so the coach does not
 * repeat a reminder). Deliberately NOT included: propose:edit (changes existing entries) and propose:context
 * (fitness/nutrition/sleep/water context is saved WITHOUT approval). Both can be added later only by the
 * user's explicit choice ("הוספת ההרשאות", UPGRADE_SCOPES).
 */
export const PAIRING_DEFAULT_SCOPES: Scope[] = [
  ...READ_SCOPES,
  "propose:meal",
  "propose:water",
  "propose:weight",
  "propose:workout",
  ...REPORT_SCOPES,
];

export const SCOPE_LABELS: Record<Scope, string> = {
  "read:profile": "פרופיל: מטרה, ימי אימון, העדפות ומגבלות תזונה",
  "read:today": "תמונת היום: יעדים, נאכל, נותר, אימון ומים",
  "read:nutrition": "תזונה: ארוחות, יעדים והיסטוריה, חיפוש מזון",
  "read:body": "משקל ומדידות",
  "read:training": "אימונים: תוכנית, היסטוריה, התקדמות ומוכנות",
  "read:habits": "מים, הרגלים והתחייבויות",
  "read:coach": "המאמן הפנימי: הודעות, תדריכים וסיכום שבועי",
  "read:proposals": "מצב ההצעות שהעוזרת שלחה",
  "propose:meal": "הצעת רישום ארוחה (נשמרת רק באישור שלך)",
  "propose:water": "הצעת רישום מים (נשמרת רק באישור שלך)",
  "propose:weight": "הצעת רישום משקל והיקף מותניים (נשמרת רק באישור שלך)",
  "propose:workout": "הצעת רישום אימון (נשמר רק באישור שלך)",
  "propose:edit": "הצעת תיקון לרישום קיים: כמות, ערכים, שם או ארוחה (נשמר רק באישור שלך; בלי מחיקה ובלי שינוי תאריך)",
  "propose:context": "העברת אילוץ או אירוע למאמן, למשל נסיעה או שבוע עמוס (נשמר רק באישור שלך)",
  "report:delivery": "תיאום: דיווח שתזכורת כבר נמסרה לך, כדי שהמאמן לא יחזור עליה",
};

export function isScope(s: unknown): s is Scope {
  return typeof s === "string" && (ALL_SCOPES as readonly string[]).includes(s);
}

export function parseScopes(raw: string | null | undefined): Scope[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter(isScope) : [];
  } catch {
    return [];
  }
}
