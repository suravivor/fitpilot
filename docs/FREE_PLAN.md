# FitPilot על Cloudflare Workers Free

ענף: `free-compat`. מיועד למשתמש אחד ועוד כמה חברים.

## מגבלות התוכנית החינמית שמשפיעות על FitPilot

| מגבלה | ערך ב-Free | איך FitPilot עומדת בה |
|---|---|---|
| זמן CPU לכל בקשת HTTP | 10ms | גיבוב סיסמה ~9ms (PBKDF2 50k), תמונות קטנות, Cron של משתמש אחד לבקשה |
| זמן CPU לכל הפעלת Cron | 10ms | ה-Worker של המתזמן כמעט רק ממתין לרשת (לא נספר כ-CPU) |
| שאילתות D1 לבקשה | 50 (`batch` = אחת) | coach-tick מעבד משתמש אחד: נמדד 15–20 שאילתות |
| Subrequests להפעלה | 50 | המתזמן מבצע עד 45 בקשות לריצה |
| בקשות ביום | 100,000 | ~1,000 ביום מה-Cron עם 10 משתמשים |

המתנה ל-fetch, ל-D1 ול-Workers AI **לא** נספרת כ-CPU. Cloudflare לא מתעדת אם זמן חישוב של WebCrypto (PBKDF2) נספר. רק Preview אמיתי יענה על זה.

## ⚠️ הגנת הסיסמאות היא פשרה זמנית

- **השיטה:** סיסמאות נשמרות כ-PBKDF2-SHA256 עם **50,000 איטרציות**, salt אקראי של 16 בתים, והשוואה בזמן קבוע.
- **לעומת ההמלצה:** OWASP (2023) ממליץ על 600,000 איטרציות. 50,000 מאפשר פיצוח offline מהיר בערך פי 12 אם ה-hash דולף.
- **הפיצוי:** לפני ה-PBKDF2 הסיסמה עוברת HMAC עם `PASSWORD_PEPPER`, סוד שנשמר ב-Cloudflare ולא במסד הנתונים. דליפה של מסד הנתונים לבדה לא מספיקה כדי להתחיל לפצח.
- **סיבת ההחלטה:** bcrypt (cost 10) לוקח ~90ms CPU, פי 9 מהמכסה. גם בתוכנית בתשלום, Workers מגביל PBKDF2 ל-100,000 איטרציות.
- **איסור:** אין לרדת מתחת ל-50,000. הקוד מסרב לכך (`MIN_ITERATIONS`).
- **אם עוברים ל-Workers Paid:** מעלים את `PBKDF2_ITERATIONS` ב-`src/lib/password.ts` (מקסימום 100,000). מספר האיטרציות שמור בתוך כל hash, כך שהישנים ממשיכים לעבוד.
- **משתמשי 1.x:** hash ישן מסוג bcrypt (`$2a$`) **לא נבדק** ונדחה, כי הבדיקה עצמה חורגת מהמכסה. החשבון לא נמחק. מחיקה או יצירה מחדש היא החלטה ידנית בנפרד, אחרי גיבוי.

## מה שונה בענף

| קובץ | שינוי |
|---|---|
| `src/lib/password.ts` (חדש) | גיבוב ואימות PBKDF2 עם pepper, פורמט עם גרסה, דחיית bcrypt |
| `src/lib/ratelimit.ts` (חדש) | 5 כישלונות ל-15 דקות לכל אימייל, 20 לכל IP, 5 למחיקת חשבון |
| `src/lib/d1-count.ts` (חדש) | ספירת שאילתות D1 בבקשה |
| `migrations/0007_auth_attempts.sql` (חדש) | טבלת ניסיונות. תוספתית בלבד |
| `src/lib/auth.ts`, `api/signup`, `api/account` | מעבר מ-bcryptjs ל-PBKDF2, הגבלת ניסיונות, תקרת 200 תווים לסיסמה |
| `api/internal/coach-tick` | `BATCH` ירד מ-40 ל-1, ומספר השאילתות מדווח בתשובה |
| `workers/coach-cron/index.js` | עד 45 בקשות לריצה, ודיווח על חיתוך או על שאילתות |
| `components/food/PhotoFlow.tsx` | תמונה ל-1024px, JPEG 0.8, ו-0.65 אם התמונה עדיין מעל 350KB |
| `api/meal-photo` | תקרת העלאה ירדה מ-8MB ל-1.5MB |
| `scripts/preview-check.mjs` (חדש) | בדיקות מול Preview אמיתי |

`bcryptjs` נשאר ב-`package.json` אבל אינו בשימוש ולא נכנס ל-build. ההסרה היא שינוי חבילות, ונעשית רק באישור.

## בדיקה ב-Preview, לפי הסדר

בדיקות מקומיות **אינן הוכחה** לתאימות ל-Production. `wrangler pages dev` לא אוכף מגבלת CPU.

1. **מסד נתונים נפרד ל-Preview (מומלץ מאוד).** ללא הגדרה, Preview עלול להשתמש באותו D1 כמו Production, והבדיקות ייצרו בו חשבונות בדיקה.
   ```bash
   npx wrangler d1 create fitpilot_db_preview
   ```
   מחברים אותו ב-Cloudflare בנתיב: Workers & Pages ← fitpilot ← Settings ← Bindings, בסביבת **Preview**, באותו שם binding: `DB`. אחר כך מריצים את כל המיגרציות עליו בלבד:
   ```bash
   npx wrangler d1 migrations apply fitpilot_db_preview --remote
   ```
2. **Secrets לסביבת Preview,** בנתיב Settings ← Variables and Secrets ← Preview: `AUTH_SECRET` (ערך חדש לבדיקה), `PASSWORD_PEPPER`, `CRON_SECRET`, ואם רוצים לבדוק Push גם `VAPID_*`. אין לגעת בערכי Production.
3. **פריסת Preview:** דוחפים את הענף `free-compat` ל-GitHub. אם הפרויקט מחובר ל-Git, Cloudflare בונה Preview אוטומטית. בלי חיבור ל-Git:
   ```bash
   npm run pages:build
   npx wrangler pages deploy .vercel/output/static --branch free-compat
   ```
4. **מעקב חי בטרמינל אחד:**
   ```bash
   npx wrangler pages deployment tail --project-name fitpilot --environment preview --format json
   ```
5. **הרצת הבדיקות בטרמינל שני:**
   ```bash
   node scripts/preview-check.mjs https://<hash>.fitpilot.pages.dev --rounds 30 --cron-secret <CRON_SECRET של Preview>
   ```
   הבדיקות כוללות הרשמה והתחברות, כל הדפים ונתיבי ה-API (30 פעם כל אחד), צ'אט ותיאור ארוחה, נעילה אחרי 5 סיסמאות שגויות, ו-coach-tick עם ספירת שאילתות.
6. **צילום ארוחה אחד מהטלפון** בכתובת ה-Preview. בודקים שהזיהוי סביר ושהבקשה לא חורגת. ב-Preview הבדיקה הזו ידנית.
7. **מטריקות:** בדשבורד של הפרויקט, Metrics ← Functions, בודקים את זמן ה-CPU (median ו-p99) ואת השגיאות.

### קריטריונים למעבר

- `preview-check` מסתיים ב-"All checks passed".
- ב-tail אין אף אירוע עם `"outcome": "exceededCpu"` ואין שגיאה 1102.
- p99 של CPU מתחת ל-8ms בכל נתיב, כדי להשאיר מרווח.
- אחרי שבוע של שימוש רגיל: עדיין אפס `exceededCpu`. Cloudflare סובלת חריגות מזדמנות, אבל Worker שחורג באופן עקבי נחסם.

### אם יש חריגה

- **ב-signup או בהתחברות:** אין לרדת מתחת ל-50,000 איטרציות בלי אישור. האפשרויות לדיון: Workers Paid, או החלטה מפורשת אחרת.
- **בנתיב אחר:** מתקנים את אותו נתיב בלבד, לפי ה-tail והמטריקות.
- **ב-coach-tick:** בודקים את `d1Queries` ואת הזמן. הנתיב כבר מעבד משתמש אחד לבקשה.

## חזרה לאחור

הקוד הקודם נמצא ב-`main`. המיגרציה 0007 תוספתית, והטבלה שהיא יוצרת לא מפריעה לגרסה הקודמת. משתמשים שנרשמו בענף הזה (PBKDF2) **לא יוכלו להתחבר** בגרסה הקודמת (bcrypt).
