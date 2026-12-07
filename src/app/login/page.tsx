import AuthForm from "@/components/auth/AuthForm";
export const runtime = "edge";
import { safeNext } from "@/lib/safe-next";
import { providerConfig } from "@/lib/oauth/flow";

const OAUTH_MSG: Record<string, string> = {
  not_linked: "החשבון החיצוני הזה עדיין לא מחובר לחשבון FitPilot. התחברו עם אימייל וסיסמה, ואז חברו אותו בהגדרות ← דרכי התחברות.",
  state: "ההתחברות לא הושלמה (הבקשה פגה). נסו שוב.",
  expired: "ההתחברות לא הושלמה בזמן. נסו שוב.",
  provider: "ההתחברות בוטלה אצל הספק.",
  token: "לא הצלחנו לאמת את החשבון החיצוני. נסו שוב.",
};

// `next` is reduced to an allowlisted internal path on the server; AuthForm checks it again.
export default function LoginPage({ searchParams }: { searchParams: { next?: string; oauth?: string } }) {
  const providers = (["google", "apple"] as const).filter((p) => !!providerConfig(p));
  const msg = searchParams.oauth ? OAUTH_MSG[searchParams.oauth] : null;
  return (
    <>
      <AuthForm mode="login" next={safeNext(searchParams.next)} />
      {(providers.length > 0 || msg) && (
        <div dir="rtl" className="mx-auto -mt-4 w-full max-w-sm px-6 pb-10" data-testid="oauth-login">
          {msg && <p className="mb-3 rounded-[10px] bg-surface p-3 text-sm" role="status">{msg}</p>}
          {providers.map((p) => (
            <a key={p} href={`/api/oauth/${p}/start?mode=login`} className="mb-2 flex h-11 w-full items-center justify-center rounded-[12px] border border-line bg-surface font-semibold">
              {p === "google" ? "התחברות עם Google" : "התחברות עם Apple"}
            </a>
          ))}
          {providers.length > 0 && <p className="text-center text-xs text-muted">עובד לחשבון שכבר חיברתם בהגדרות. לא נוצר חשבון חדש.</p>}
        </div>
      )}
    </>
  );
}
