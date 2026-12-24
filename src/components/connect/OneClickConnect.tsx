"use client";
// One-click assistant connection (the main path). The user never sees or copies a key:
// tap → one-time code (10 minutes) → one tap opens WhatsApp with the message prefilled → the assistant exchanges
// the code itself → this screen turns "connected" on its own. Disconnect is one tap and takes effect immediately.
// Nothing is created on page load: a code is created ONLY when the user taps the button (POST).
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Copy, Loader2, MessageCircle, Unplug, Zap } from "lucide-react";
import Link from "next/link";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import QrCode from "./QrCode";

export type PairingStatus = "pending" | "connected" | "expired" | "cancelled" | "revoked";
export interface PairingPoll {
  status: PairingStatus;
  tokenId: string | null;
  lastUsedAt: string | null;
  expiresAt: string;
  scopes: string[];
}
interface Created {
  id: string;
  code: string;
  message: string;
  whatsappUrl: string;
  expiresAt: string;
  name: string;
}

export const PAIR_POLL_MS = 3_000;

/** Seconds left on a code, never negative. */
export function secondsLeft(expiresAt: string, now = Date.now()): number {
  return Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
}

export function mmss(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

/** Short, non-technical summary of what the default connection can do (shown before and after connecting). */
export function permissionSummary(scopes: string[]): string[] {
  const has = (p: string) => scopes.some((s) => s.startsWith(p));
  const out: string[] = [];
  if (has("read:")) out.push("לראות את הנתונים שלך ב-FitPilot (תזונה, אימונים, משקל, יעדים)");
  if (has("propose:")) out.push("לרשום מה שאישרתם לה בצ'אט (אפשר לבטל ולערוך כאן). הערכות תמונה לא ודאיות מחכות לאישור שלכם");
  if (scopes.includes("report:delivery")) out.push("לתאם תזכורות, כדי שלא תקבלו את אותה תזכורת פעמיים");
  return out;
}

export default function OneClickConnect({ name = "Instinct", onChanged }: { name?: string; onChanged?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [poll, setPoll] = useState<PairingPoll | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const status: PairingStatus | null = poll?.status ?? (created ? "pending" : null);
  const left = created ? secondsLeft(created.expiresAt, now) : 0;

  const check = useCallback(async (id: string) => {
    const r = await fetch(`/api/connect/manage/pairings/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const p = (await r.json()) as PairingPoll;
    setPoll(p);
    return p;
  }, []);

  // Poll only while the code is waiting, only while the page is visible, and never after the code expired.
  // After "connected" keep polling (slower) until the assistant's first successful call, max 10 minutes.
  useEffect(() => {
    if (!created) return;
    const waitingForFirstCall = status === "connected" && !poll?.lastUsedAt;
    if (status !== "pending" && !waitingForFirstCall) return;
    const stopAt = status === "pending" ? new Date(created.expiresAt).getTime() : Date.now() + 10 * 60_000;
    const stop = () => {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
    const run = async () => {
      setNow(Date.now());
      if (Date.now() >= stopAt + 2_000) {
        stop();
        if (status === "pending") setPoll((p) => ({ ...(p ?? { tokenId: null, lastUsedAt: null, scopes: [] }), status: "expired", expiresAt: created.expiresAt }));
        return;
      }
      if (document.visibilityState !== "visible") return;
      const p = await check(created.id);
      if (p && p.status === "connected" && status === "pending") onChanged?.();
    };
    timer.current = setInterval(run, status === "pending" ? PAIR_POLL_MS : PAIR_POLL_MS * 3);
    const onVis = () => document.visibilityState === "visible" && run();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [created, status, poll?.lastUsedAt, check, onChanged]);

  async function start() {
    setBusy(true);
    const r = await fetch("/api/connect/manage/pairings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(name !== "Instinct" ? { name } : {}) });
    const d = (await r.json().catch(() => ({}))) as Partial<Created> & { error?: string };
    setBusy(false);
    if (!r.ok || !d.id || !d.code || !d.message || !d.whatsappUrl || !d.expiresAt)
      return toast(d.error === "TOO_MANY_TOKENS" ? "יש כבר 10 חיבורים פעילים. נתקו חיבור לפני שמחברים חדש." : "לא הצלחנו להתחיל את החיבור. נסו שוב.", "error");
    setPoll(null);
    setNow(Date.now());
    setCreated({ id: d.id, code: d.code, message: d.message, whatsappUrl: d.whatsappUrl, expiresAt: d.expiresAt, name: d.name ?? name });
  }

  async function cancel() {
    if (!created) return;
    await fetch(`/api/connect/manage/pairings/${encodeURIComponent(created.id)}`, { method: "DELETE" }).catch(() => {});
    setCreated(null);
    setPoll(null);
  }

  async function disconnect() {
    if (!poll?.tokenId) return;
    const r = await fetch(`/api/connect/manage/tokens/${encodeURIComponent(poll.tokenId)}`, { method: "DELETE" });
    if (!r.ok) return toast("הניתוק נכשל. נסו שוב או נתקו בהגדרות ← עוזרות AI.", "error");
    setPoll({ ...poll, status: "revoked" });
    toast(`${created?.name ?? name} נותקה. היא כבר לא יכולה לגשת ל-FitPilot.`);
    onChanged?.();
  }

  function copy(text: string, label: string) {
    navigator.clipboard?.writeText(text).then(
      () => toast(label),
      () => toast("ההעתקה נכשלה. סמנו והעתיקו ידנית.", "error")
    );
  }

  // ---------- idle ----------
  if (!created || !status) {
    return (
      <div data-testid="oneclick">
        <Button onClick={start} disabled={busy} size="lg" className="w-full" data-testid="oneclick-start">
          {busy ? <Loader2 size={18} className="animate-spin" /> : <Zap size={18} />} חיבור {name} בלחיצה אחת
        </Button>
        <p className="mt-2 text-center text-xs text-muted">בלי מפתחות ובלי העתקות. פחות מדקה.</p>
      </div>
    );
  }

  const who = created.name;

  // ---------- connected ----------
  if (status === "connected") {
    return (
      <div className="space-y-3" data-testid="oneclick" aria-live="polite">
        <p className="flex items-center gap-2 rounded-[14px] bg-sage-soft p-3 font-semibold text-sage" data-testid="oneclick-status">
          <CheckCircle2 size={20} /> {who} מחוברת ל-FitPilot
        </p>
        <p className="text-sm text-muted" data-testid="oneclick-firstcall">
          {poll?.lastUsedAt ? `${who} כבר קראה את הנתונים בהצלחה.` : `${who} קיבלה גישה ועכשיו קוראת את הנתונים בפעם הראשונה.`}
        </p>
        <ul className="list-disc space-y-1 ps-5 text-sm" data-testid="oneclick-perms">
          {permissionSummary(poll?.scopes ?? []).map((p) => <li key={p}>{p}</li>)}
        </ul>
        <div className="grid grid-cols-2 gap-2">
          <Link href="/settings/assistants" className="flex h-12 items-center justify-center rounded-[14px] border border-line bg-surface text-sm font-semibold">
            הרשאות והצעות
          </Link>
          <Button variant="secondary" onClick={disconnect} data-testid="oneclick-disconnect">
            <Unplug size={16} /> ניתוק
          </Button>
        </div>
      </div>
    );
  }

  // ---------- ended ----------
  if (status !== "pending" || left === 0) {
    const text = status === "revoked" ? `${who} נותקה. הגישה נחסמה מיד.` : status === "cancelled" ? "החיבור בוטל." : "הקוד פג תוקף (10 דקות) ולא שימש.";
    return (
      <div className="space-y-3" data-testid="oneclick" aria-live="polite">
        <p className="rounded-[14px] bg-paper p-3 text-sm" data-testid="oneclick-status">{text}</p>
        <Button onClick={start} disabled={busy} className="w-full" data-testid="oneclick-restart">
          <Zap size={18} /> {status === "revoked" ? `חיבור ${who} מחדש` : "יצירת קוד חדש"}
        </Button>
      </div>
    );
  }

  // ---------- pending: one tap to send ----------
  return (
    <div className="space-y-3" data-testid="oneclick" aria-live="polite">
      <a
        href={created.whatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex h-14 items-center justify-center gap-2 rounded-[16px] bg-coral-strong text-base font-semibold text-on-coral"
        data-testid="oneclick-whatsapp"
      >
        <MessageCircle size={20} /> שליחה ל-{who} ב-WhatsApp
      </a>
      <p className="text-center text-sm text-muted">ההודעה כבר כתובה. רק לבחור את {who} וללחוץ שליחה. המסך הזה יתעדכן לבד.</p>
      <p className="flex items-center justify-center gap-2 text-sm" data-testid="oneclick-status">
        <Loader2 size={16} className="animate-spin" /> ממתין ל-{who} · {mmss(left)}
      </p>
      <details className="rounded-[14px] bg-paper p-3 text-sm">
        <summary className="cursor-pointer font-medium">על מחשב, או העוזרת במכשיר אחר?</summary>
        <p className="mt-2">סרקו בטלפון שיש בו WhatsApp — ההודעה תיפתח מוכנה:</p>
        <div className="my-2 flex justify-center">
          <QrCode value={`${typeof window !== "undefined" ? window.location.origin : ""}/q#${created.code.replace("-", "")}`} label={`קוד QR לחיבור ${who}`} />
        </div>
        <p className="mt-2">או כתבו לה את הקוד החד-פעמי, או העתיקו את ההודעה המלאה:</p>
        <p className="ltr my-2 text-center font-mono text-2xl font-bold tracking-widest" data-testid="oneclick-code">{created.code}</p>
        <Button variant="secondary" size="sm" className="w-full" onClick={() => copy(created.message, "ההודעה הועתקה")}>
          <Copy size={14} /> העתקת ההודעה
        </Button>
        <p className="mt-2 text-xs text-muted">הקוד הוא לא מפתח: הוא עובד פעם אחת בלבד, ל-10 דקות. אחרי השימוש הוא חסר ערך.</p>
      </details>
      <button onClick={cancel} className="block w-full text-center text-sm text-muted underline" data-testid="oneclick-cancel">
        ביטול
      </button>
    </div>
  );
}
