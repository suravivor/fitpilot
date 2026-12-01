# העלאת FitPilot 2.0 לאוויר

> **Workers Free:** הענף `free-compat` מותאם לתוכנית החינמית (סיסמאות PBKDF2, הגבלת ניסיונות, Cron של משתמש אחד לבקשה). לפני Production חייבים לעבור את הבדיקות ב-Preview אמיתי — ראו [docs/FREE_PLAN.md](docs/FREE_PLAN.md).

הסדר חשוב: **קודם מסד הנתונים, אחר כך הקוד.** המיגרציה מוסיפה עמודות וטבלאות בלבד (לא מוחקת ולא משנה נתונים), כך שהגרסה הקיימת ממשיכה לעבוד גם אחריה.

## 1. מיגרציה למסד הנתונים (D1)

במחשב עם Node מותקן, מתוך תיקיית הפרויקט:

```bash
npm ci
npx wrangler login
npx wrangler d1 migrations apply fitpilot_db --remote
```

יוחלו המיגרציות החדשות:
- `0005_fitpilot2_coach_platform.sql` – טבלאות המאמן, ההתראות, ההרגלים, התוכניות, ושדות חדשים. כולל השלמת "תאריך מקומי" לארוחות קיימות.
- `0006_seed_food_reference.sql` – 118 מזונות נפוצים (ערכי ייחוס ל-100 גרם).
- `0007_auth_attempts.sql` – טבלה להגבלת ניסיונות התחברות שגויים (ענף `free-compat`).

> בלי טרמינל? אפשר להדביק את תוכן שני הקבצים (לפי הסדר) ב-Cloudflare ← D1 ← fitpilot_db ← Console. במקרה כזה הריצו גם:
> `INSERT INTO d1_migrations (name) VALUES ('0005_fitpilot2_coach_platform.sql'), ('0006_seed_food_reference.sql'), ('0007_auth_attempts.sql');`
> כדי ש-wrangler לא ינסה להריץ אותן שוב בעתיד.

## 2. מפתחות להתראות ולתזמון

```bash
node scripts/generate-vapid-keys.mjs
```

הסקריפט מדפיס שלושה ערכים. ב-Cloudflare ← Workers & Pages ← fitpilot ← Settings ← Variables and Secrets, הוסיפו אותם כ-**Secret** (ב-Production):

| שם | מה זה |
|---|---|
| `VAPID_PUBLIC_KEY` | מפתח ציבורי להתראות Push |
| `VAPID_PRIVATE_KEY` | מפתח פרטי להתראות Push |
| `CRON_SECRET` | סיסמה משותפת בין המתזמן לאפליקציה |
| `PASSWORD_PEPPER` | מפתח סודי לגיבוב סיסמאות (32+ תווים). יוצרים פעם אחת: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. **אסור לשנות או לאבד אותו אחרי שיש משתמשים** — כל הסיסמאות יפסיקו לעבוד. שמרו עותק במקום בטוח. בלעדיו ההרשמה מחזירה 503. |

`AUTH_SECRET` כבר קיים — לא לשנות אותו (שינוי ינתק את כל המשתמשים).

## 3. העלאת הקוד

דחיפה ל-`main` ב-GitHub → Cloudflare Pages בונה ומפרסם אוטומטית (כמו היום).

## 4. המתזמן (Cron) — מה שהופך את המאמן ליוזם

ל-Cloudflare Pages אין Cron Triggers, לכן יש Worker קטן נפרד שמעיר את האפליקציה כל 15 דקות:

```bash
cd workers/coach-cron
npx wrangler deploy
npx wrangler secret put CRON_SECRET   # אותו ערך כמו בשלב 2
```

אם הכתובת של האתר אינה `https://fitpilot.pages.dev`, עדכנו את `APP_URL` ב-`workers/coach-cron/wrangler.toml` לפני ה-deploy.
בדיקה ידנית: `curl -H "x-cron-secret: <הערך>" https://fitpilot-coach-cron.<החשבון>.workers.dev/run`

Cron Triggers כלולים בתוכנית החינמית של Workers.

## 5. (רשות) שמירת תמונות ארוחות ב-R2

בלי R2 הכול עובד — התמונה מנותחת ולא נשמרת. כדי לשמור תמונות (תמונה ממוזערת ביומן):

1. `npx wrangler r2 bucket create fitpilot-photos` (בחשבון שלא הפעיל R2 בעבר, Cloudflare עשויה לבקש אמצעי תשלום גם לשכבה החינמית — זו החלטה שלכם).
2. להסיר את סימני ההערה משלוש השורות של `[[r2_buckets]]` ב-`wrangler.toml`, ולדחוף.

**לא להסיר את ההערה לפני שה-bucket קיים** — אחרת הפריסה תיכשל.

## 6. בדיקות אחרי העלאה

1. כניסה עם משתמש קיים → הנתונים, הארוחות וההיסטוריה במקום.
2. צילום ארוחה אמיתית → מסך אישור עם פריטים נפרדים.
3. הגדרות ← התראות ← הפעלה ← "שליחת התראת בדיקה".
   ב-iPhone: קודם שיתוף ← הוספה למסך הבית, ולפתוח משם (iOS 16.4 ומעלה).
4. שיחה עם המאמן: "כמה חלבון נשאר לי?"
5. ב-Cloudflare ← Workers ← fitpilot-coach-cron ← Logs: שורת `coach-tick` כל 15 דקות.

## מודלי AI

| תפקיד | סדר ניסיון |
|---|---|
| ניתוח תמונות | Gemma 4 26B ← Llama 3.2 11B Vision ← Moondream 3.1 |
| המאמן (שיחה) | Gemma 4 26B ← Llama 3.3 70B fp8-fast ← Llama 4 Scout |

- **Llama 3.2 Vision דורש אישור רישיון חד-פעמי של Meta** בחשבון Cloudflare. האפליקציה לא מאשרת בשמכם. בלי האישור הקריאה נכשלת והמערכת עוברת ל-Moondream. לאישור (פעם אחת):
  `curl https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/run/@cf/meta/llama-3.2-11b-vision-instruct -H "Authorization: Bearer <TOKEN>" -d '{"prompt":"agree"}'`
- המודלים שהופסקו (llava-1.5-7b, llama-3.1-8b ועוד) חסומים בקוד, גם אם משתנה סביבה מצביע עליהם.
- אפשר לקבוע מודל ראשי אחר בלי שינוי קוד דרך `VISION_MODEL` / `COACH_MODEL`.
- אם אף מודל לא עונה: הודעה כנה ואפשרות לתאר במילים או לחפש, בלי ערכים מנוחשים.

## פיתוח מקומי

```bash
cp .dev.vars.example .dev.vars   # ולמלא ערכים
npm run db:migrate:local
npm run pages:build && npx wrangler pages dev .vercel/output/static
npm test        # בדיקות יחידה
npm run typecheck
```
