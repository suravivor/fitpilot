// "המשך עם Google" on the sign-in and sign-up pages (server component: reads which providers are configured).
import { canSignup, providerConfig, type Provider } from "@/lib/oauth/flow";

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

function GoogleMark() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 48 48" className="me-2">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export default function OAuthButtons({ mode, oauth }: { mode: "login" | "signup"; oauth?: string }) {
  const all = (["google", "apple"] as Provider[]).filter((p) => !!providerConfig(p));
  // On the sign-up page only providers that can open an account are offered.
  const providers = mode === "signup" ? all.filter(canSignup) : all;
  const msg = oauth ? OAUTH_MSG[oauth] ?? null : null;
  if (!providers.length && !msg) return null;
  return (
    <div dir="rtl" className="mx-auto -mt-4 w-full max-w-[420px] px-5 pb-10" data-testid="oauth-buttons">
      {msg && <p className="mb-3 rounded-[10px] bg-surface p-3 text-sm" role="status">{msg}</p>}
      {providers.length > 0 && (
        <div className="mb-3 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />או<span className="h-px flex-1 bg-line" /></div>
      )}
      {providers.map((p) => (
        <a key={p} href={`/api/oauth/${p}/start?mode=${mode}`} className="mb-2 flex h-12 w-full items-center justify-center rounded-[14px] border border-line bg-surface font-semibold">
          {p === "google" ? <><GoogleMark />המשך עם Google</> : "התחברות עם Apple"}
        </a>
      ))}
      {providers.includes("google") && (
        <p className="text-center text-xs text-muted">
          {mode === "signup" ? "נפתח חשבון חדש לפי חשבון Google שלך. לא נוצרת סיסמה." : "כבר חיברת את Google בהגדרות? תיכנס לחשבון שלך. אין לך חשבון? ייפתח חשבון חדש."}
        </p>
      )}
      {providers.includes("apple") && <p className="mt-1 text-center text-xs text-muted">Apple עובד לחשבון שכבר חיברתם בהגדרות.</p>}
    </div>
  );
}
