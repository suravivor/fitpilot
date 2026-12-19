"use client";
// Settings → "Ways to sign in": link Google / Apple to THIS account, or unlink. Data never moves:
// it is the same account, reachable by another key.
import { useEffect, useState } from "react";
import { L, type Lang } from "@/lib/i18n-inline";

type Provider = "google" | "apple";
interface Identity { id: string; provider: Provider; email: string | null; privateEmail: boolean; linkedAt: string }
const NAME: Record<Provider, string> = { google: "Google", apple: "Apple" };

const MSG: Record<string, [string, string]> = {
  "linked-google": ["Google חובר לחשבון. מעכשיו אפשר להתחבר גם דרכו — לאותו חשבון ולאותם נתונים.", "Google is linked. You can now sign in with it — same account, same data."],
  "linked-apple": ["Apple חובר לחשבון. מעכשיו אפשר להתחבר גם דרכו — לאותו חשבון ולאותם נתונים.", "Apple is linked. You can now sign in with it — same account, same data."],
  identity_locked: ["לחשבון בלי סיסמה, חשבון ה-Google הוא דרך הכניסה עצמה, ולכן אי אפשר להחליף אותו בחשבון Google אחר. לא שונה דבר.", "For an account without a password, its Google account is the way in, so it can't be replaced by another Google account. Nothing changed."],
  linked_elsewhere: ["החשבון החיצוני הזה כבר מחובר לחשבון FitPilot אחר, ולכן לא חובר.", "That account is already linked to another FitPilot account, so it was not linked."],
  session_mismatch: ["החיבור לא הושלם: בדפדפן מחובר משתמש אחר.", "Not linked: a different user is signed in in this browser."],
  state: ["החיבור לא הושלם (הבקשה פגה או לא זוהתה). נסו שוב.", "Not linked (the request expired or was not recognised). Try again."],
  expired: ["החיבור לא הושלם בזמן. נסו שוב.", "Not linked in time. Try again."],
  provider: ["החיבור בוטל או נדחה אצל הספק.", "Cancelled or refused at the provider."],
  token: ["לא הצלחנו לאמת את החשבון החיצוני. נסו שוב.", "We could not verify the external account. Try again."],
};

export interface SignInData { configured: Record<Provider, boolean>; identities: Identity[]; hasPassword?: boolean }

/**
 * The one source of truth for what this card shows: the linked identities and the password, as the server
 * reports them. A "linked" message from the URL (?signin=linked-google) is shown ONLY if that provider is
 * really linked now — a stale or hand-made URL can never make Google look connected.
 */
export function signInView(data: SignInData, message: string | null | undefined, lang: Lang) {
  const isLinked = (p: Provider) => data.identities.some((i) => i.provider === p);
  const linkedMsg = message?.startsWith("linked-") ? (message.slice(7) as Provider) : null;
  const show = message && MSG[message] && (!linkedMsg || isLinked(linkedMsg)) ? MSG[message][lang === "he" ? 0 : 1] : null;
  return {
    note: show,
    password: data.hasPassword !== false, // older servers didn't report it: keep the previous display
    providers: (["google", "apple"] as Provider[]).map((p) => ({ p, linked: data.identities.find((i) => i.provider === p) ?? null })),
  };
}

export default function SignInMethods({ lang, message }: { lang: Lang; message?: string | null }) {
  const [data, setData] = useState<SignInData | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = () => fetch("/api/account/identities").then((r) => r.json() as Promise<SignInData>).then(setData).catch(() => {});
  useEffect(() => {
    load();
    // The URL message is read once and removed, so a refresh / back never repeats it.
    if (message && typeof window !== "undefined") history.replaceState(null, "", window.location.pathname + window.location.hash);
  }, [message]);
  useEffect(() => {
    if (data) setNote((n) => n ?? signInView(data, message, lang).note);
  }, [data, message, lang]);
  if (!data) return null;
  const view = signInView(data, null, lang);
  const anyConfigured = data.configured.google || data.configured.apple;
  const unlink = async (id: string) => {
    const r = await fetch(`/api/account/identities?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    setNote(r.ok ? L(lang, "החיבור הוסר. ההתחברות עם סיסמה ממשיכה לעבוד.", "Unlinked. Password sign-in still works.") : L(lang, "אי אפשר להסיר את דרך ההתחברות האחרונה.", "You can't remove the last way to sign in."));
    load();
  };
  return (
    <section id="signin-methods" className="mb-5 rounded-card bg-surface p-4 shadow-lift" data-testid="signin-methods">
      <h2 className="font-bold">{L(lang, "דרכי התחברות", "Ways to sign in")}</h2>
      <p className="mt-1 text-xs text-muted">{L(lang, "חיבור Google או Apple לחשבון הזה. החשבון, היומן, ההיסטוריה והחיבורים נשארים בדיוק כמו שהם.", "Link Google or Apple to this account. Your account, diary, history and connections stay exactly as they are.")}</p>
      {note && <p className="mt-2 rounded-[10px] bg-surface-2 p-2 text-sm" role="status">{note}</p>}
      <ul className="mt-3 divide-y divide-line">
        <li className="flex items-center justify-between py-2 text-sm" data-testid="signin-password" data-state={view.password ? "active" : "none"}>
          <span>{L(lang, "אימייל וסיסמה", "Email & password")}</span>
          <span className="text-muted">{view.password ? L(lang, "פעיל", "Active") : L(lang, "לא הוגדרה סיסמה", "No password set")}</span>
        </li>
        {view.providers.map(({ p, linked }) => {
          return (
            <li key={p} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block" data-testid={`signin-${p}`} data-state={linked ? "linked" : "not_linked"}>
                  {NAME[p]} · <span className={linked ? "font-semibold text-sage" : "text-muted"}>{linked ? L(lang, "מחובר", "Connected") : L(lang, "לא מחובר", "Not connected")}</span>
                </span>
                {linked && <span className="block truncate text-xs text-muted">{linked.privateEmail ? L(lang, "כתובת מוסתרת של Apple", "Apple private relay address") : <span className="ltr">{linked.email ?? ""}</span>}</span>}
              </span>
              {linked ? (
                <button className="shrink-0 text-xs font-semibold text-coral-strong" onClick={() => unlink(linked.id)}>{L(lang, "ניתוק", "Unlink")}</button>
              ) : data.configured[p] ? (
                <a className="shrink-0 rounded-[10px] bg-ink px-3 py-1.5 text-xs font-semibold text-paper" href={`/api/oauth/${p}/start?mode=link`}>{L(lang, "חיבור", "Link")}</a>
              ) : (
                <span className="shrink-0 text-xs text-muted">{L(lang, "עדיין לא הוגדר", "Not set up yet")}</span>
              )}
            </li>
          );
        })}
      </ul>
      {!anyConfigured && <p className="mt-2 text-xs text-muted">{L(lang, "ההתחברות עם Google ו-Apple תופעל אחרי הגדרת מפתחות הספק (RUN-FITPILOT.cmd sign-in).", "Google and Apple sign-in turn on once the provider keys are set (RUN-FITPILOT.cmd sign-in).")}</p>}
    </section>
  );
}
