// "המשך עם Google" on the sign-in and sign-up pages (server component: reads which providers are configured).
import { canSignup, providerConfig, type Provider } from "@/lib/oauth/flow";
import GoogleMark from "./GoogleMark";

// One fixed text for every refused sign-up (unverified / missing / already-registered e-mail):
// it must never reveal whether an address has a FitPilot account.
export const OAUTH_MSG: Record<string, string> = {
  signup_unavailable: "לא הצלחנו לפתוח חשבון עם חשבון Google הזה. אם כבר יש לך חשבון FitPilot, התחבר/י עם אימייל וסיסמה וחבר/י את Google בהגדרות ← דרכי התחברות.",
  not_linked: "החשבון החיצוני הזה עדיין לא מחובר לחשבון FitPilot. התחברו עם אימייל וסיסמה, ואז חברו אותו בהגדרות ← דרכי התחברות.",
  state: "ההתחברות לא הושלמה (הבקשה פגה). נסו שוב.",
  expired: "ההתחברות לא הושלמה בזמן. נסו שוב.",
  provider: "ההתחברות בוטלה אצל הספק.",
  token: "לא הצלחנו לאמת את החשבון החיצוני. נסו שוב.",
};


export default function OAuthButtons({ mode, oauth }: { mode: "login" | "signup"; oauth?: string }) {
  const all = (["google", "apple"] as Provider[]).filter((p) => !!providerConfig(p));
  // On the sign-up page only providers that can open an account are offered.
  const providers = mode === "signup" ? all.filter(canSignup) : all;
  const msg = oauth ? OAUTH_MSG[oauth] ?? null : null;
  if (!providers.length && !msg) return null;
  return (
    <div dir="rtl" data-testid="oauth-buttons">
      {msg && <p className="mb-3 rounded-[10px] bg-paper p-3 text-sm" role="status">{msg}</p>}
      {providers.map((p) => (
        <a key={p} href={`/api/oauth/${p}/start?mode=${mode}`} className="mb-2 flex h-12 w-full items-center justify-center rounded-[14px] border border-line bg-paper font-semibold">
          {p === "google" ? <><GoogleMark />המשך עם Google</> : "התחברות עם Apple"}
        </a>
      ))}
      {providers.includes("google") && (
        <p className="text-center text-xs text-muted">
          {mode === "signup" ? "נפתח חשבון חדש לפי חשבון Google שלך, בלי סיסמה." : "כבר חיברת את Google? תיכנס לחשבון שלך. אין לך חשבון? ייפתח חשבון חדש."}
        </p>
      )}
      {providers.includes("apple") && <p className="mt-1 text-center text-xs text-muted">Apple עובד לחשבון שכבר חיברתם בהגדרות.</p>}
      {providers.length > 0 && (
        <div className="mt-3 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />או עם אימייל<span className="h-px flex-1 bg-line" /></div>
      )}
    </div>
  );
}
