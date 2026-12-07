# שחרור Life Coach: סדר פעולות מבוקר

**לא מבצעים שום שלב בלי אישור סופי ומפורש של רביב.** פועלים ביום, בתיקיית הפרויקט במחשב, בסדר הזה.
עוצרים בכל ✖ ולא מדלגים. לא מדפיסים ערכי Secrets.

## 0. שמירה על מה שקיים (קריאה בלבד)
```
git status
git log --oneline -5
git stash list
```
שום דבר לא נמחק ולא נדרס. אם יש עבודה לא שמורה, היא נכנסת לענף הגיבוי בשלב 1.

## 1. ענף גיבוי עם קוד הגרסה החיה המלא (לפני ה-Patch)
1. מעתיקים את `verify-release.mjs` (קובץ נפרד שצורף) ל-`scripts/` ומריצים:
   ```
   node scripts/verify-release.mjs --stage=backup
   ```
   ✔ נדרש:
   - admin, health, welcome ו-lib/admin קיימים.
   - כל המיגרציות 0001–0010 קיימות.
   - לפחות 145 בדיקות ירוקות. עשר הבדיקות שקיימות רק במחשב מסומנות "not on origin/main".
   - אין Secrets, מפתחות Probe או גיבויי DB בקבצים שיעלו.
   - אין קבצי בדיקה שה-.gitignore משמיט.
2. יוצרים את הענף, מבצעים Commit ומעלים:
   ```
   git switch -c backup/live-0ed73af-release-202612061216
   git add -A
   git commit -m "Backup: live production 0ed73af+release-202612061216 (full code, incl. local-only tests)"
   git push -u origin backup/live-0ed73af-release-202612061216
   ```
   `main` לא משתנה. הריפו ציבורי, ולכן שלב 1.1 הוא חובה.
3. ענף נפרד עם כל תיקוני Life Coach והחלטות A ו-B, כולל הבדיקות החדשות. נוצר מתוך ענף הגיבוי, כך שהגיבוי עצמו נשאר ללא שינוי:
   ```
   git switch -c release/life-coach
   git apply --check fitpilot-stage1-2.patch
   git apply fitpilot-stage1-2.patch
   npm ci
   npm run verify:release            # --stage=release: ≥190 בדיקות, הכול ירוק, אין סודות
   npm run typecheck
   git add -A && git commit -m "Life Coach + Push privacy (A) + per-user Open Food Facts (B) + DB safety + release checks + approval Origin guard + OpenAPI operationId"
   git push -u origin release/life-coach
   ```
   `main` לא משתנה גם כאן.

## 2. ניקוי אבטחה (לפני הפריסה של Life Coach!)
מתוך תיקיית חבילת השחרור הקיימת (`fitpilot-release-package`):
```
npx wrangler pages secret delete ASSWORD_PEPPER --project-name fitpilot
node setup-connect.mjs probe-off
```
- `probe-off` פורס מחדש את **אותה גרסה חיה**, ולכן חייב לרוץ **לפני** שלב 3. אחרי שלב 3 הוא היה מחזיר את האתר לגרסה הקודמת.
- בדיקה: ב-`/api/health` מופיע `connectProbe` שאינו `active`, ולא מופיע `misnamedPepperKeys`.
- **רק אחרי שהבדיקה עברה** מוחקים את `%USERPROFILE%\fitpilot-connect-probe-*.txt`, ואת פריט ה-Probe ב-Vault של Instinct. המפתח האישי של Instinct נשאר.
- לא נוגעים ב-`%USERPROFILE%\fitpilot-db-backup-*.sql`.

## 3. Life Coach (מתוך הענף `release/life-coach`)
1. מוודאים שהענף הנוכחי הוא `release/life-coach` ושהכול כבר ב-Commit (`git status` נקי).
2. Build: `npm run pages:build`. מעדכנים את חותמת ה-build ב-Health (למשל `<commit>+lifecoach-YYYYMMDDHHmm`) באותה שיטה שבה נקבעה `0ed73af+release-202612061216`.
3. Migration: גיבוי מלא, ורק 0011.
   ```
   npm run db:migrate:prod:check -- --expect=0011_life_coach.sql --require-applied=0009_nutrition_quality.sql,0010_site_content.sql
   npm run db:migrate:prod       -- --expect=0011_life_coach.sql --require-applied=0009_nutrition_quality.sql,0010_site_content.sql
   ```
   הסקריפט:
   - מוודא שהיעד הוא מסד ה-Production `8bb17311…`.
   - מוודא ש-0009 ו-0010 כבר הוחלו, ושהממתינה היחידה היא 0011.
   - מגבה לתיקיית הבית, ו**נעצר אם הגיבוי נכשל או ריק**.
   - רק אחר כך מריץ את 0011. הוא לא פורס.
4. פריסה ובדיקת סיום אחת:
   ```
   npx wrangler pages deploy .vercel/output/static --project-name fitpilot --branch main
   npm run verify:production -- --build=<חותמת ה-build החדשה>
   ```
   הבדיקה עוברת רק אם כל אלה מתקיימים:
   - ready, וה-build החי הוא החדש.
   - probe לא פעיל.
   - connect, ‏push ו-connectTables פעילים.
   - אין Secret שגוי.
   - `/welcome` מחזיר 200, ו-Connect בלי מפתח מחזיר 401.
   - מיגרציה 0011 הוחלה, ו-0009 ו-0010 עדיין קיימות.

## חזרה אחורה
- **קוד:** ב-Cloudflare בוחרים ב-Deployments את הפריסה הקודמת ולוחצים Rollback. 0011 מוסיפה בלבד, והגרסה הקודמת ממשיכה לעבוד איתה.
- **נתונים:** מקובץ הגיבוי שנוצר בשלב 3.3.
- **Probe:** לא מחזירים אותו. אם צריך, יוצרים Probe חדש עם `setup-connect.mjs probe`.
