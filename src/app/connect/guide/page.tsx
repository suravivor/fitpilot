import Link from "next/link";
import type { Metadata } from "next";
import { ALL_READ_TOOLS, PROPOSE_TOOLS, REPORT_TOOLS } from "@/lib/connect/registry";
import { ALL_SCOPES, SCOPE_LABELS } from "@/lib/connect/scopes";
import { ASSISTANT_USER_AGENT, PAIR_PATH, VAULT_ITEM_NAME } from "@/lib/connect/activation";
import { ASSISTANT_RULES, BRIEFING_VERSION, USER_CLARIFICATIONS } from "@/lib/connect/guidance";

export const runtime = "edge";
export const metadata: Metadata = { title: "מדריך חיבור עוזרת AI · FitPilot", robots: { index: false } };

// Public, static guide for the user AND their assistant. No user data, no secrets.
// Tool and scope lists come from the code registry, so the guide never drifts from the API.
const ERRORS: Array<[string, string]> = [
  ["401", "מפתח חסר, שגוי, שבוטל או שפג תוקפו, או שנשלח לא בכותרת Authorization. בודקים את פריט ה-Vault ואת הכותרת."],
  ["403", "לחיבור אין הרשאה לכלי הזה. אפשר להוסיף הרשאות במסך 'עוזרות מחוברות'."],
  ["404 CONNECT_DISABLED", "החיבור לעוזרות כבוי כרגע ב-FitPilot."],
  ["409", "אותו clientRequestId עם תוכן אחר, או שהרישום השתנה מאז הצעת התיקון."],
  ["410", "פג התוקף של ההצעה (24 שעות). שולחים הצעה חדשה."],
  ["422", "נתונים לא תקינים: מזון לא מזוהה, תאריך עתידי, ערכים שלא מתאימים זה לזה, או רישום שלא נמצא."],
  ["429", "יותר מדי קריאות. מחכים דקה."],
];

export default function GuidePage() {
  const h2 = "mt-8 text-lg font-bold";
  const code = "ltr block overflow-x-auto rounded-[12px] bg-surface-2 p-3 text-xs";
  return (
    <main className="mx-auto min-h-screen w-full max-w-[720px] px-5 pb-20 pt-[max(env(safe-area-inset-top),24px)] text-[15px] leading-relaxed">
      <h1 className="text-[26px] font-extrabold">מדריך: חיבור עוזרת AI ל-FitPilot</h1>
      <p className="mt-2 text-muted">
        המדריך מיועד גם למשתמש וגם לעוזרת. FitPilot היא מקור האמת לנתונים. העוזרת קוראת נתונים ומציעה רישומים, וכל שינוי נשמר רק אחרי שהמשתמש מאשר אותו בתוך FitPilot.
        החיבור עובד עם עוזרות שיודעות לשלוח בקשות HTTPS עם כותרת Authorization ולשמור סודות בצורה מאובטחת. אין התחייבות לתאימות עם כל ספק.
      </p>

      <h2 className={h2}>שלושה דברים שחשוב לדעת</h2>
      <ul className="mt-2 list-disc space-y-1 ps-5" data-testid="user-clarifications">
        {USER_CLARIFICATIONS.map((c) => <li key={c}>{c}</li>)}
      </ul>

      <h2 className={h2}>תדריך לעוזרת (גרסה <span className="ltr">{BRIEFING_VERSION}</span>)</h2>
      <p className="mt-2 text-sm text-muted">העוזרת מקבלת את התדריך הזה אוטומטית בכל קריאה ל-get_briefing (בשדה assistant_guidance), ובכל תשובה מופיע מספר הגרסה, כך שעוזרות שכבר מחוברות מתעדכנות בלי שום פעולה מצדך.</p>
      <ol className="ltr mt-2 list-decimal space-y-1 ps-5 text-left text-sm" dir="ltr">
        {ASSISTANT_RULES.map((r) => <li key={r}>{r}</li>)}
      </ol>

      <h2 id="pair" className={h2}>0. חיבור בלחיצה אחת (קוד חד-פעמי)</h2>
      <p className="mt-2">
        המשתמש לוחץ &quot;חיבור בלחיצה אחת&quot; ב-FitPilot ושולח לעוזרת הודעה עם קוד חד-פעמי. הקוד הוא לא מפתח: הוא בתוקף 10 דקות ועובד פעם אחת בלבד. העוזרת מחליפה אותו במפתח בקריאה אחת:
      </p>
      <code className={code}>{`POST ${PAIR_PATH}
Content-Type: application/json
User-Agent: ${ASSISTANT_USER_AGENT}

{"code":"XXXX-XXXX","assistantName":"אודיה"}`}</code>
      <ul className="mt-2 list-disc space-y-1 ps-5">
        <li>
          התשובה (201) מכילה את המפתח פעם אחת בלבד. העוזרת שומרת אותו ב-Vault בפריט בשם <b className="ltr">{VAULT_ITEM_NAME}</b>, ולא כותבת אותו בצ&apos;אט.
        </li>
        <li>assistantName (לא חובה): השם של העוזרת, כפי שיופיע למשתמש במסכי האישור.</li>
        <li>תשובה 400 זהה לקוד שגוי, שפג, שבוטל או שכבר שימש: מבקשים מהמשתמש ללחוץ שוב על החיבור.</li>
        <li>
          כדאי לשלוח תמיד User-Agent מזהה (למשל <span className="ltr">{ASSISTANT_USER_AGENT}</span>): Cloudflare עלולה לחסום User-Agent ברירת מחדל של סקריפט (שגיאה 1010) לפני שהבקשה מגיעה ל-FitPilot.
        </li>
        <li>אחרי השמירה: קוראים ל-get_briefing. החיבור הזה זהה לחיבור במפתח ידני: אותן הרשאות, אותו ניתוק ואותו תיעוד.</li>
      </ul>

      <h2 id="mcp" className={h2}>חיבור MCP עם OAuth (לעוזרות שתומכות ב-MCP)</h2>
      <p className="mt-2">
        כתובת שרת ה-MCP: <span className="ltr font-mono">/api/mcp</span> (Streamable HTTP, תשובות JSON). העוזרת מוצאת את פרטי ההתחברות לבד (
        <span className="ltr font-mono">/.well-known/oauth-protected-resource</span>), נרשמת (Dynamic Client Registration), והמשתמש מאשר במסך ההסכמה של FitPilot. מתקבל
        מפתח רגיל עם ההרשאות המינימליות — אותו סוג חיבור, אותו ניתוק ואותו תיעוד. אפשר גם לשלוח מפתח FitPilot קיים בכותרת Authorization: Bearer.
      </p>

      <h2 className={h2}>1. שמירת המפתח (מפתח ידני, למתקדמים)</h2>
      <ul className="mt-2 list-disc space-y-1 ps-5">
        <li>
          את המפתח שומרים ב-Vault של העוזרת, בפריט בשם <b className="ltr">{VAULT_ITEM_NAME}</b>, ומפעילים את הרשאת השימוש בפריט.
        </li>
        <li>לא מדביקים את המפתח בצ&apos;אט, בוואטסאפ או בכתובת.</li>
      </ul>

      <h2 className={h2}>2. זיהוי</h2>
      <p className="mt-2">כל בקשה נשלחת עם הכותרת הבאה בלבד. מפתח בכתובת או בפרמטר נדחה.</p>
      <code className={code}>Authorization: Bearer &lt;the key from the Vault item &quot;{VAULT_ITEM_NAME}&quot;&gt;</code>
      <p className="mt-2">כתובת הבסיס לכלים:</p>
      <code className={code}>https://fitpilot.pages.dev/api/connect/v1/tools/&lt;tool&gt;</code>

      <h2 className={h2}>3. בדיקה ראשונה (קריאה בלבד)</h2>
      <code className={code}>GET /api/connect/v1/tools/get_today?format=text</code>
      <p className="mt-2">תשובה 200 עם סיכום קצר של היום. רק אחרי שהקריאה הזו מצליחה, המסך ב-FitPilot יציג &quot;החיבור אומת&quot;.</p>

      <h2 className={h2}>4. כלים</h2>
      <p className="mt-2">
        תיאור מלא של הפרמטרים:{" "}
        <a href="/api/connect/v1/openapi" className="ltr text-coral-strong underline">/api/connect/v1/openapi</a>
      </p>
      <h3 className="mt-3 font-semibold">קריאה (GET)</h3>
      <ul className="mt-1 space-y-1 text-sm">
        {ALL_READ_TOOLS.map((t) => (
          <li key={t.name}>
            <code className="ltr">{t.name}</code> — <span className="text-muted">{t.summary}</span>
          </li>
        ))}
      </ul>
      <h3 className="mt-3 font-semibold">הצעות (POST, JSON), נשמרות רק באישור</h3>
      <ul className="mt-1 space-y-1 text-sm">
        {PROPOSE_TOOLS.map((t) => (
          <li key={t.name}>
            <code className="ltr">{t.name}</code> — <span className="text-muted">{t.summary}</span>
          </li>
        ))}
      </ul>
      <h3 className="mt-3 font-semibold">תיאום (POST)</h3>
      <ul className="mt-1 space-y-1 text-sm">
        {REPORT_TOOLS.map((t) => (
          <li key={t.name}>
            <code className="ltr">{t.name}</code> — <span className="text-muted">{t.summary}</span>
          </li>
        ))}
      </ul>

      <h2 className={h2}>5. הרשאות</h2>
      <ul className="mt-2 space-y-1 text-sm">
        {ALL_SCOPES.map((s) => (
          <li key={s}>
            <code className="ltr">{s}</code> — {SCOPE_LABELS[s]}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-muted">אין הרשאה למחיקה, לשינוי תאריך, יעדים, תוכנית אימונים, פרופיל, הגדרות או הרשאות.</p>

      <h2 className={h2}>6. הצעות ואישור</h2>
      <ul className="mt-2 list-disc space-y-1 ps-5">
        <li>לכל הצעה שולחים <code className="ltr">clientRequestId</code> ייחודי. שליחה חוזרת של אותה הצעה לא יוצרת כפילות.</li>
        <li>הצעה בתוקף 24 שעות. היא נשמרת רק אחרי אישור המשתמש בתוך FitPilot. אישור בוואטסאפ אינו אישור.</li>
        <li>
          מצב ההצעה בודקים ב-<code className="ltr">get_proposals</code>. רק <code className="ltr">approved</code> פירושו שנשמר. אל תכתבו &quot;נשמר&quot; לפני כן.
        </li>
        <li>הערכה (למשל מתמונה) מסמנים כהערכה, לא כנתון מדויק.</li>
      </ul>

      <h2 id="troubleshooting" className={h2}>7. פתרון תקלות</h2>
      <p className="mt-2">אם אחרי כמה דקות המסך עדיין &quot;ממתין&quot;:</p>
      <ol className="mt-1 list-decimal space-y-1 ps-5">
        <li>האם נשמר פריט ב-Vault בשם <b className="ltr">{VAULT_ITEM_NAME}</b>?</li>
        <li>האם הרשאת השימוש בפריט מופעלת?</li>
        <li>האם העוזרת שולפת את המפתח מה-Vault?</li>
        <li>האם המפתח נשלח בכותרת Authorization: Bearer, ולא בגוף הבקשה או בכתובת?</li>
      </ol>
      <table className="mt-3 w-full text-sm">
        <tbody className="divide-y divide-line">
          {ERRORS.map(([c, d]) => (
            <tr key={c}>
              <td className="ltr py-1.5 pe-3 align-top font-mono text-xs">{c}</td>
              <td className="py-1.5">{d}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className={h2}>8. ביטול ופרטיות</h2>
      <ul className="mt-2 list-disc space-y-1 ps-5">
        <li>מבטלים חיבור בכל רגע ב-FitPilot, במסך &quot;עוזרות מחוברות&quot;. הביטול מיידי, והחשבון והנתונים לא נפגעים.</li>
        <li>העוזרת לא מקבלת כתובת מייל, סיסמה, מפתחות או הגדרות אבטחה.</li>
        <li>מועבר רק מידע מובנה ורלוונטי. אין להעביר תמלילי שיחות.</li>
      </ul>

      <p className="mt-10 text-center text-sm">
        <Link href="/connect" className="text-coral-strong underline">חזרה לחיבור</Link>
      </p>
    </main>
  );
}
