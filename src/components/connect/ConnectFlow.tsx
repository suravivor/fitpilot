"use client";
// The simplified connection flow (FITPILOT_CONNECT_UX_SPEC.md §3):
// create connection → save the key in the assistant's Vault → activation message + automatic verification.
// A key is created ONLY when the user clicks the button (POST). Nothing is created on page load.
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, Copy, KeyRound, Loader2, MessageCircle, RefreshCw } from "lucide-react";
import Link from "next/link";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import { activationMessage, whatsappLink, VAULT_ITEM_NAME, GUIDE_PATH } from "@/lib/connect/activation";
import { USER_CLARIFICATIONS } from "@/lib/connect/guidance";
import OneClickConnect from "./OneClickConnect";

export type ConnStatus = "waiting" | "verified" | "expired" | "revoked";
type State = { status: ConnStatus; lastUsedAt: string | null; createdAt: string; missingScope: string | null };

const POLL_MS = 15_000;
const POLL_WINDOW_MS = 10 * 60_000;
const DAYS = [7, 30, 90, 180];
/** Default connection name (matches DEFAULT_CONNECTION_NAME on the server). */
export const DEFAULT_NAME = "Instinct";

export function toDate(s: string) {
  return new Date(s.includes("T") ? s : s.replace(" ", "T") + "Z");
}

export function ago(s: string | null): string {
  if (!s) return "—";
  const min = Math.max(0, Math.round((Date.now() - toDate(s).getTime()) / 60000));
  if (min < 1) return "ממש עכשיו";
  if (min < 60) return `לפני ${min} דקות`;
  const h = Math.round(min / 60);
  if (h < 24) return `לפני ${h} שעות`;
  return toDate(s).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
}

export function shortScope(labels: Record<string, string>, s: string | null): string {
  if (!s) return "";
  return (labels[s] ?? s).split(":")[0];
}

function TroubleshootHint({ name }: { name: string }) {
  return (
    <div className="rounded-[14px] bg-carbs-soft p-3 text-sm" data-testid="connect-help">
      <p className="font-semibold">החיבור עוד לא אומת. בדרך כלל חסר אחד מהשלבים האלה:</p>
      <ol className="mt-1 list-decimal space-y-0.5 ps-5">
        <li>
          המפתח נשמר ב-Vault של {name} בפריט בשם <b className="ltr">{VAULT_ITEM_NAME}</b>, בדיוק בשם הזה.
        </li>
        <li>אם {name} ביקשה אישור להשתמש בפריט, אישרתם אותו.</li>
        <li>שלחתם ל-{name} את הודעת ההפעלה.</li>
      </ol>
      <p className="mt-2">
        כל השלבים בוצעו? כתבו ל-{name}: "בדקי שוב את החיבור ל-FitPilot". ברגע שהבדיקה תצליח, הסטטוס כאן יתעדכן לבד.
      </p>
      <a href={`${GUIDE_PATH}#troubleshooting`} className="mt-1 inline-block text-xs font-medium text-coral-strong">
        פרטים טכניים עבור העוזרת
      </a>
    </div>
  );
}

export default function ConnectFlow({
  scopeLabels,
  hasVerified = false,
  presetName,
  onChanged,
  hideTitle = false,
}: {
  scopeLabels: Record<string, string>;
  hasVerified?: boolean;
  presetName?: string | null;
  onChanged?: () => void;
  hideTitle?: boolean;
}) {
  const allScopes = Object.keys(scopeLabels);
  const [advanced, setAdvanced] = useState(false);
  const [help, setHelp] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(allScopes);
  const [days, setDays] = useState(90);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ id: string; token: string; name: string; message: string } | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [checking, setChecking] = useState(false);
  const [, tick] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (presetName) setName(presetName);
  }, [presetName]);

  const check = useCallback(async (id: string) => {
    const r = await fetch(`/api/connect/manage/tokens/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const s = (await r.json()) as State;
    setState(s);
    return s;
  }, []);

  // Polling: only while waiting, only while the page is visible, at most 10 minutes from creation.
  useEffect(() => {
    if (!created || !state || state.status !== "waiting") return;
    const startedAt = toDate(state.createdAt).getTime();
    const stop = () => {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
    const run = async () => {
      if (Date.now() - startedAt >= POLL_WINDOW_MS) {
        stop();
        tick((x) => x + 1);
        return;
      }
      if (document.visibilityState !== "visible") return;
      const s = await check(created.id);
      if (!s || s.status !== "waiting") {
        stop();
        if (s?.status === "verified") onChanged?.();
      }
    };
    const start = () => {
      stop();
      if (document.visibilityState === "visible" && Date.now() - startedAt < POLL_WINDOW_MS) timer.current = setInterval(run, POLL_MS);
    };
    const onVis = () => (document.visibilityState === "visible" ? (run(), start()) : stop());
    start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [created, state, check, onChanged]);

  async function create() {
    if (advanced && !scopes.length) return toast("צריך לפחות הרשאה אחת", "error");
    setBusy(true);
    const body = advanced ? { ...(name.trim() ? { name: name.trim() } : {}), scopes, days } : name.trim() ? { name: name.trim() } : {};
    const r = await fetch("/api/connect/manage/tokens", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = (await r.json().catch(() => ({}))) as { id?: string; token?: string; name?: string; error?: string };
    setBusy(false);
    if (!r.ok || !d.id || !d.token)
      return toast(d.error === "TOO_MANY_TOKENS" ? "יש כבר 10 חיבורים פעילים. בטלו חיבור לפני שיוצרים חדש." : "יצירת החיבור נכשלה", "error");
    setCreated({ id: d.id, token: d.token, name: d.name ?? (name.trim() || DEFAULT_NAME), message: activationMessage(window.location.origin) });
    setState({ status: "waiting", lastUsedAt: null, createdAt: new Date().toISOString(), missingScope: null });
    setName("");
    onChanged?.();
  }

  function copy(text: string, label: string) {
    navigator.clipboard?.writeText(text).then(
      () => toast(label),
      () => toast("ההעתקה נכשלה. סמנו והעתיקו ידנית.", "error")
    );
  }

  function done() {
    // The key is never shown again after this.
    setCreated(null);
    setState(null);
    onChanged?.();
  }

  // ---------- after creation ----------
  if (created && state) {
    const who = created.name || DEFAULT_NAME;
    const waitedOut = state.status === "waiting" && Date.now() - toDate(state.createdAt).getTime() >= POLL_WINDOW_MS;
    return (
      <section className="mb-5 rounded-card bg-surface p-4 shadow-lift" aria-live="polite">
        {(!hideTitle || state.status === "verified") && <h2 className="mb-1 text-lg font-bold">{state.status === "verified" ? `${who} מחוברת ל-FitPilot` : `חיבור ${who} ל-FitPilot`}</h2>}
        <p className="mb-4 text-sm text-muted">פעולה ידנית אחת, שמירת המפתח ב-Vault. כל השאר קורה לבד.</p>

        <ol className="space-y-5">
          <li>
            <h3 className="mb-1 font-semibold">1. שמירת המפתח ב-Vault של {who}</h3>
            <p className="mb-2 text-sm">
              העתיקו את המפתח ושמרו אותו ב-Vault של {who} בפריט בשם <b className="ltr">{VAULT_ITEM_NAME}</b>. אם צריך, בקשו מ-{who} קישור ל-Vault. אל תדביקו את המפתח בצ'אט. הוא מוצג עכשיו פעם אחת בלבד.
            </p>
            <div className="flex items-center gap-2 rounded-[14px] bg-paper p-3">
              <code className="ltr min-w-0 flex-1 break-all text-xs" data-testid="connect-key">{created.token}</code>
              <Button size="sm" variant="secondary" onClick={() => copy(created.token, "המפתח הועתק")}>
                <Copy size={16} /> העתקת מפתח
              </Button>
            </div>
          </li>

          <li>
            <h3 className="mb-1 font-semibold">2. שליחת הודעת ההפעלה ל-{who}</h3>
            <p className="mb-2 text-sm text-muted">ההודעה לא כוללת את המפתח. אחרי שתשלחו אותה, {who} תבצע בדיקת חיבור קצרה.</p>
            <pre className="whitespace-pre-wrap break-words rounded-[14px] bg-paper p-3 font-sans text-sm leading-relaxed" data-testid="activation-message">{created.message}</pre>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => copy(created.message, "ההודעה הועתקה")}>
                <Copy size={16} /> העתקת ההודעה
              </Button>
              <a href={whatsappLink(created.message)} target="_blank" rel="noopener noreferrer" className="flex h-12 items-center justify-center gap-2 rounded-[14px] border border-line bg-surface font-semibold">
                <MessageCircle size={16} /> פתיחה ב-WhatsApp
              </a>
            </div>
          </li>

          <li>
            <h3 className="mb-1 font-semibold">3. אימות אוטומטי</h3>
            {state.status === "verified" ? (
              <p className="flex items-center gap-2 rounded-[14px] bg-sage-soft p-3 text-sm font-semibold text-sage" data-testid="connect-status">
                <CheckCircle2 size={18} /> החיבור אומת · פעילות אחרונה: {ago(state.lastUsedAt)}
              </p>
            ) : state.status === "waiting" ? (
              <div className="space-y-2">
                {!waitedOut && (
                  <p className="flex items-center gap-2 text-sm" data-testid="connect-status">
                    <Loader2 size={16} className="animate-spin" /> ממתין לבדיקת החיבור של {who}. אין צורך לעשות כאן כלום.
                  </p>
                )}
                {state.missingScope && (
                  <p className="rounded-[14px] bg-coral-soft p-3 text-sm">
                    {who} ניסתה להשתמש ב{shortScope(scopeLabels, state.missingScope)}, ואין לחיבור הרשאה לזה.
                  </p>
                )}
                {waitedOut || help ? (
                  <>
                    <TroubleshootHint name={who} />
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={checking}
                      onClick={async () => {
                        setChecking(true);
                        await check(created.id);
                        setChecking(false);
                      }}
                    >
                      <RefreshCw size={14} /> בדיקה מחדש
                    </Button>
                  </>
                ) : (
                  <button onClick={() => setHelp(true)} className="text-sm font-medium text-coral-strong underline" data-testid="connect-help-toggle">
                    משהו לא עובד?
                  </button>
                )}
              </div>
            ) : (
              <p className="text-sm">{state.status === "expired" ? "פג תוקף החיבור." : "החיבור בוטל."}</p>
            )}
          </li>
        </ol>

        <Button variant="secondary" className="mt-5 w-full" onClick={done}>
          סיימתי
        </Button>
        {state.status !== "verified" && (
          <p className="mt-2 text-center text-xs text-muted">אפשר לסגור את הדף ולהמשיך כרגיל. האימות יופיע בהגדרות ← עוזרות AI ברגע ש-{who} תסיים.</p>
        )}
      </section>
    );
  }

  // ---------- before creation ----------
  return (
    <section className="mb-5 rounded-card bg-surface p-4 shadow-lift">
      {!hideTitle && <h2 className="mb-1 text-lg font-bold">{hasVerified ? "Instinct מחוברת ל-FitPilot" : "חיבור Instinct ל-FitPilot"}</h2>}
      <p className="mb-4 text-sm text-muted">
        Instinct תוכל לראות את הנתונים שלך ולהציע רישומים. מה שאישרתם לה בצ'אט נרשם, ואפשר לבטל או לערוך אותו כאן. הערכות תמונה לא ודאיות ומנות שנראות כפולות מחכות לאישור שלכם באפליקציה. אפשר לנתק בלחיצה אחת בכל רגע.
      </p>
      <ul className="mb-4 list-disc space-y-1 ps-5 text-xs text-muted" data-testid="connect-clarifications">
        {USER_CLARIFICATIONS.map((c) => <li key={c}>{c}</li>)}
      </ul>
      {/* Main path: one click, no key to copy. The manual key stays under "advanced" for experienced users. */}
      <OneClickConnect name={presetName?.trim() || DEFAULT_NAME} onChanged={onChanged} />
      {!hasVerified && (
        <p className="mt-3 text-center text-sm">
          <Link href="/" className="text-muted underline" data-testid="connect-skip">
            המשך בלי Instinct
          </Link>
          <span className="block text-xs text-muted">המאמן של FitPilot עובד במלואו גם בלי חיבור. אפשר לחזור לזה בכל זמן.</span>
        </p>
      )}

      <button onClick={() => setAdvanced((v) => !v)} aria-expanded={advanced} className="mt-3 flex items-center gap-1 text-sm text-muted">
        <ChevronDown size={16} className={advanced ? "rotate-180" : ""} /> מתקדם: מפתח ידני
      </button>
      {advanced && (
        <div className="mt-3 space-y-4" data-testid="connect-advanced">
          <p className="text-xs text-muted">למשתמשים מתקדמים ולעוזרות אחרות: יוצרים מפתח, שומרים אותו בעצמכם ב-Vault של העוזרת, ובוחרים הרשאות ותוקף. זה אותו סוג חיבור, עם אותו ניתוק ואותו תיעוד.</p>
          <p className="text-xs text-muted" data-testid="mcp-address">
            עוזרת שתומכת ב-MCP יכולה להתחבר בלי מפתח: כתובת השרת <span className="ltr font-mono">{typeof window !== "undefined" ? window.location.origin : ""}/api/mcp</span>, והאישור נעשה כאן במסך הסכמה.
          </p>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">שם החיבור (למשל לעוזרת אחרת)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={DEFAULT_NAME} className="h-12 w-full rounded-[14px] border border-line bg-paper px-3" />
          </label>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">הרשאות (המומלצות מסומנות)</legend>
            <ul className="space-y-1">
              {allScopes.map((s) => (
                <li key={s}>
                  <label className="flex items-start gap-2 py-1 text-sm">
                    <input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} className="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--sage))]" />
                    <span>{scopeLabels[s]}</span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-muted">אין הרשאה למחיקה, לשינוי יעדים, תוכניות, פרופיל או הגדרות. תיקונים נשלחים כהצעה לאישור.</p>
          </fieldset>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">תוקף</span>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-12 w-full rounded-[14px] border border-line bg-paper px-3">
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {d} ימים
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-muted">
            עוזרת אחרת: החיבור מתאים לעוזרת ששומרת סודות בצורה מאובטחת ושולחת בקשות HTTPS עם כותרת Authorization. אין התחייבות לתאימות עם כל ספק.{" "}
            <Link href={GUIDE_PATH} className="text-coral-strong underline">מדריך טכני</Link>
          </p>
          <Button onClick={create} disabled={busy} variant="secondary" className="w-full" data-testid="connect-instinct">
            <KeyRound size={18} /> יצירת מפתח ידני
          </Button>
        </div>
      )}
    </section>
  );
}
