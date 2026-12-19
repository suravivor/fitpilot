"use client";
import { setPushWanted, syncPush, type PushReport } from "@/lib/push/client";
import type { PushState } from "@/lib/push/state";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { Bell, BellOff, Brain, LogOut, Palette, Target, Trash2, User, Utensils } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import type { UserSettings } from "@/lib/db";
import type { MemoryItem } from "@/lib/repo/coach";
import { Button } from "../ui/Button";
import { Segmented } from "../ui/Segmented";
import { Sheet } from "../ui/Sheet";
import { Stepper } from "../ui/Stepper";
import { toast } from "../ui/Toast";

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="mb-5 rounded-card bg-surface p-4 shadow-lift">
      <h2 className="mb-3 flex items-center gap-2 font-bold">
        <span className="text-coral-strong">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Toggle({ label, desc, on, onChange }: { label: string; desc?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        {desc && <span className="block text-xs text-muted">{desc}</span>}
      </span>
      <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className={`relative h-7 w-12 shrink-0 rounded-pill transition ${on ? "bg-sage" : "bg-line"}`}>
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? "end-0.5" : "start-0.5"}`} />
      </button>
    </label>
  );
}

/** One honest sentence per real push state. "On" is said only when this device will actually receive. */
function pushLabel(st: PushState | "loading", lang: "he" | "en"): string {
  const t: Record<PushState | "loading", [string, string]> = {
    loading: ["בודק את מצב ההתראות במכשיר…", "Checking this device…"],
    on: ["התראות פעילות במכשיר הזה — המכשיר רשום בשרת ומקבל.", "On — this device is registered and receives."],
    off: ["התראות כבויות במכשיר הזה (אין מנוי בדפדפן).", "Off for this device (no browser subscription)."],
    denied: ["ההתראות חסומות בהגדרות הדפדפן. כדי לקבל: לאפשר התראות לאתר בהגדרות הדפדפן, ואז לחזור לכאן.", "Blocked in browser settings. Allow notifications for this site, then come back."],
    unsupported: ["הדפדפן לא תומך בהתראות. ב-iPhone: שיתוף ← הוספה למסך הבית, ואז לפתוח משם.", "This browser can't do push. On iPhone: Share → Add to Home Screen, then open from there."],
    not_configured: ["התראות Push לא הוגדרו בשרת. ההודעות מופיעות בתוך האפליקציה.", "Push isn't configured on the server. Messages appear inside the app."],
    server_keys_invalid: ["מפתחות ה-Push בשרת אינם זוג תואם, ולכן אף התראה לא תגיע. צריך לתקן את ההגדרה בשרת.", "The server's push keys don't match, so nothing can be delivered. The server setting must be fixed."],
    server_missing: ["הדפדפן מנוי, אבל השרת לא מכיר את המכשיר — לא יישלחו אליו התראות עד שירשם מחדש.", "The browser is subscribed but the server doesn't know this device — nothing is sent until it re-registers."],
    key_mismatch: ["המנוי בדפדפן נוצר עם מפתח שרת ישן, ולכן ההתראות נדחות. צריך לרשום מחדש.", "This subscription was made with an old server key, so pushes are rejected. Re-register."],
    failing: ["המכשיר רשום, אבל השליחות האחרונות אליו נכשלו.", "Registered, but recent sends to this device failed."],
  };
  return t[st][lang === "he" ? 0 : 1];
}


export default function SettingsPanel({
  lang,
  name: initialName,
  settings,
  profile,
  target,
  memory: initialMemory,
  notifications,
  pushConfigured,
  hasPassword = true,
  reauthProvider = null,
  reauthDeleteOn = false,
}: {
  lang: Lang;
  name: string;
  settings: UserSettings;
  profile: { dietary_prefs: string | null; allergies: string | null; training_days_per_week: number | null; equipment: string | null; activity_level: string | null; timezone: string };
  target: { calories: number; protein: number; carbs: number; fat: number } | null;
  memory: MemoryItem[];
  notifications: Array<{ id: string; title: string; status: string; created_at: string }>;
  pushConfigured: boolean;
  /** false for accounts opened with Google: deletion is confirmed by typing the e-mail instead. */
  hasPassword?: boolean;
  /** Accounts without a password confirm deletion by signing in again with this linked provider. */
  reauthProvider?: "google" | "apple" | null;
  /** Server switch GOOGLE_REAUTH_DELETE: while off, the Google step is a check only and nothing can be deleted. */
  reauthDeleteOn?: boolean;
}) {
  const router = useRouter();
  const [s, setS] = useState(settings);
  const [name, setName] = useState(initialName);
  const [prefs, setPrefs] = useState(profile.dietary_prefs ?? "");
  const [allergies, setAllergies] = useState(profile.allergies ?? "");
  const [memory, setMemory] = useState(initialMemory);
  // The REAL state of this device (browser subscription + server registration + valid server keys), not a toggle.
  const [pushState, setPushState] = useState<PushState | "loading">("loading");
  // Server view of this device: the browser alone can say "subscribed" while the server dropped it.
  const [pushDiag, setPushDiag] = useState<{ thisDevice: "registered" | "failing" | "missing" | null; lastSuccessAt: string | null; lastNotification: { status: string; error: string | null; createdAt: string } | null } | null>(null);
  async function applyReport(r: PushReport) {
    setPushState(r.state);
    setPushDiag(r.diag);
    return r;
  }
  async function reRegister() {
    try {
      const r = await applyReport(await syncPush({ repair: true, create: true }));
      toast(r.state === "on" ? L(lang, "המכשיר נרשם מחדש להתראות", "Device re-registered") : L(lang, "הרישום לא הושלם — ראו את ההסבר למטה", "Re-registration didn't complete — see below"), r.state === "on" ? "ok" : "error");
    } catch {
      toast(L(lang, "הרישום נכשל", "Re-registration failed"), "error");
    }
  }
  const [editTargets, setEditTargets] = useState(false);
  const [t, setT] = useState(target ?? { calories: 2000, protein: 140, carbs: 200, fat: 65 });
  const [del, setDel] = useState(false);
  const [pw, setPw] = useState("");
  // Re-verification ticket returned by /api/oauth/{provider}/callback as #reauth=… (never sent to the server in a URL).
  const [reauth, setReauth] = useState<string | null>(null);
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1)).get("reauth");
    const err = new URLSearchParams(window.location.search).get("reauth");
    if (h) {
      setReauth(h);
      setDel(true);
      history.replaceState(null, "", window.location.pathname);
    } else if (err === "checked_ok") {
      setDel(true);
      toast(L(lang, "הבדיקה עברה: Google שלח זמן התחברות תקין וטרי לחשבון המקושר. המחיקה עצמה עדיין סגורה עד שתופעל.", "Check passed: Google sent a valid, fresh sign-in time. Deletion itself is still switched off."), "ok");
      history.replaceState(null, "", window.location.pathname);
    } else if (err) {
      setDel(true);
      const msg: Record<string, string> = {
        reauth_mismatch: L(lang, "זה לא חשבון ה-Google שמחובר לחשבון הזה.", "That's not the Google account linked to this account."),
        reauth_stale: L(lang, "Google לא אישר התחברות מ-10 הדקות האחרונות. התנתק/י מחשבון Google בדפדפן, התחבר/י אליו שוב ונסה/י מיד.", "Google didn't confirm a sign-in in the last 10 minutes. Sign out of Google in this browser, sign in again and retry right away."),
        reauth_no_auth_time: L(lang, "Google לא שלח את זמן ההתחברות, ולכן אי אפשר לאשר מחיקה כרגע. החשבון לא נמחק.", "Google didn't send the sign-in time, so deletion can't be confirmed right now. Nothing was deleted."),
      };
      toast(msg[err] ?? L(lang, "האימות לא הושלם. נסה שוב.", "Verification didn't complete. Try again."), "error");
      history.replaceState(null, "", window.location.pathname);
    }
  }, [lang]);

  useEffect(() => {
    // Real state on open; repairs what it can without a prompt (lost server registration, old server key).
    syncPush({ repair: true }).then(applyReport).catch(() => setPushState("unsupported"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(patch: Record<string, unknown>, quiet = false) {
    const res = await fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
    if (!res.ok) return toast(L(lang, "לא נשמר", "Not saved"), "error");
    if (!quiet) toast(L(lang, "נשמר", "Saved"));
    router.refresh();
  }

  async function enablePush() {
    setPushState("loading");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setPushState(perm === "denied" ? "denied" : "off");
      setPushWanted(true);
      const r = await applyReport(await syncPush({ repair: true, create: true }));
      if (r.state === "on") {
        setS({ ...s, notifications_enabled: 1 });
        toast(L(lang, "ההתראות הופעלו במכשיר הזה", "Notifications enabled on this device"));
      } else toast(L(lang, "ההרשמה לא הושלמה — ראו את ההסבר במסך", "Not completed — see the explanation on screen"), "error");
    } catch {
      toast(L(lang, "לא הצלחתי להפעיל התראות. ב-iPhone צריך קודם להוסיף את האפליקציה למסך הבית.", "Couldn't enable notifications. On iPhone, add the app to your Home Screen first."), "error");
      setPushState("off");
    }
  }

  async function disablePush() {
    setPushWanted(false);
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch("/api/push/subscribe", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
      await sub.unsubscribe();
    }
    setPushState("off");
    toast(L(lang, "ההתראות כובו במכשיר הזה", "Notifications off on this device"));
  }

  const set = (k: keyof UserSettings, v: unknown, apiKey: string) => {
    setS({ ...s, [k]: v } as UserSettings);
    save({ [apiKey]: v }, true);
  };

  return (
    <div>
      <Section icon={<User size={20} />} title={L(lang, "פרופיל", "Profile")}>
        <div className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={L(lang, "שם", "Name")} className="h-12 min-w-0 flex-1 rounded-[14px] border border-line bg-paper px-3" />
          <Button variant="secondary" onClick={() => save({ displayName: name })}>{L(lang, "שמירה", "Save")}</Button>
        </div>
        <div className="mt-4">
          <div className="mb-1.5 text-sm font-medium">{L(lang, "אימונים בשבוע", "Workouts per week")}</div>
          <div className="grid grid-cols-7 gap-1.5">
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <button key={n} onClick={() => save({ trainingDaysPerWeek: n })} aria-pressed={profile.training_days_per_week === n} className={`h-10 rounded-[10px] text-sm font-semibold ${profile.training_days_per_week === n ? "bg-ink text-paper" : "bg-surface-2"}`}>{n}</button>
            ))}
          </div>
        </div>
        <p className="mt-3 text-xs text-muted">{L(lang, `אזור זמן: ${profile.timezone}`, `Timezone: ${profile.timezone}`)}</p>
      </Section>

      <Section icon={<Target size={20} />} title={L(lang, "יעדים יומיים", "Daily targets")}>
        {target ? (
          <div className="grid grid-cols-4 gap-2 text-center">
            {[
              [target.calories, L(lang, "קלוריות", "kcal"), "text-coral-strong"],
              [target.protein, L(lang, "חלבון", "protein"), "text-protein"],
              [target.carbs, L(lang, "פחמימות", "carbs"), "text-carbs"],
              [target.fat, L(lang, "שומן", "fat"), "text-fat"],
            ].map(([v, l, c]) => (
              <div key={l as string} className="rounded-[12px] bg-surface-2 py-2">
                <div className={`num ltr text-[26px] ${c}`}>{v}</div>
                <div className="text-[11px] text-muted">{l}</div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">{L(lang, "אין יעד פעיל.", "No active target.")}</p>
        )}
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => setEditTargets(true)}>{L(lang, "עריכת יעדים", "Edit targets")}</Button>
        <p className="mt-2 text-xs text-muted">{L(lang, "המאמן מציע עדכונים בבדיקה השבועית — אבל רק אתה מחליט.", "Your coach suggests updates in the weekly check-in — but you decide.")}</p>
      </Section>

      <Section icon={<Bell size={20} />} title={L(lang, "התראות והמאמן", "Notifications & coach")}>
        {!pushConfigured && <p className="mb-2 rounded-[12px] bg-carbs-soft p-3 text-xs">{L(lang, "התראות Push עדיין לא הוגדרו בשרת. ההודעות של המאמן יופיעו בינתיים בתוך האפליקציה.", "Push isn't configured on the server yet. Coach messages still appear inside the app.")}</p>}
        <div className="flex items-center gap-3 rounded-[14px] bg-surface-2 p-3">
          {pushState === "on" ? <Bell size={20} className="text-sage" /> : <BellOff size={20} className="text-muted" />}
          <div className="min-w-0 flex-1 text-sm">
            <span data-testid="push-state" data-state={pushState}>{pushLabel(pushState, lang)}</span>
          </div>
          {pushState === "off" && <Button size="sm" onClick={enablePush} disabled={!pushConfigured}>{L(lang, "הפעלה", "Enable")}</Button>}
          {pushState === "on" && <Button size="sm" variant="secondary" onClick={disablePush}>{L(lang, "כיבוי", "Disable")}</Button>}
          {(pushState === "server_missing" || pushState === "key_mismatch" || pushState === "failing") && <Button size="sm" onClick={reRegister}>{L(lang, "תיקון", "Fix")}</Button>}
        </div>
        {(pushState === "on" || pushState === "failing" || pushState === "server_missing") && pushDiag && (
          <div className="mt-2 rounded-[12px] bg-surface-2 p-3 text-xs" data-testid="push-diag">
            {pushDiag.thisDevice === "registered" ? (
              <p>{L(lang, "המכשיר רשום בשרת לקבלת התראות.", "This device is registered on the server.")}</p>
            ) : (
              <>
                <p className="font-semibold">
                  {pushDiag.thisDevice === "failing"
                    ? L(lang, "השליחה למכשיר הזה נכשלה כמה פעמים, והשרת הפסיק לשלוח אליו.", "Sending to this device failed repeatedly, so the server stopped.")
                    : L(lang, "הדפדפן מסומן כמנוי, אבל המכשיר לא רשום בשרת, ולכן התראות לא נשלחות אליו.", "The browser is subscribed, but the server doesn't have this device, so nothing is sent.")}
                </p>
                <button onClick={reRegister} className="mt-1 font-medium text-coral-strong underline">{L(lang, "רישום המכשיר מחדש", "Re-register this device")}</button>
              </>
            )}
            {pushDiag.lastSuccessAt && <p className="mt-1 text-muted">{L(lang, "התראה אחרונה שהגיעה למכשיר: ", "Last delivered: ")}<span className="ltr">{new Date(pushDiag.lastSuccessAt.replace(" ", "T") + (pushDiag.lastSuccessAt.includes("Z") ? "" : "Z")).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}</span></p>}
            {pushDiag.lastNotification?.status === "FAILED" && pushDiag.lastNotification.error && (
              <p className="mt-1 text-muted">{L(lang, "השליחה האחרונה נכשלה: ", "Last send failed: ")}<span className="ltr">{pushDiag.lastNotification.error}</span></p>
            )}
          </div>
        )}
        {pushState === "on" && (
          <button
            onClick={async () => {
              const r = await fetch("/api/push/test", { method: "POST" });
              const d = (await r.json().catch(() => ({}))) as { sent?: number; devices?: number; errors?: string[]; error?: string };
              const delivered = r.ok && (d.sent ?? 0) > 0;
              const msg = delivered
                ? L(lang, `נשלחה התראת בדיקה (${d.sent}/${d.devices} מכשירים)`, `Test sent (${d.sent}/${d.devices} devices)`)
                : d.error === "NO_SUBSCRIPTION"
                  ? L(lang, "אין מכשיר רשום בשרת. לחצו על 'רישום המכשיר מחדש'.", "No device registered on the server. Tap 'Re-register this device'.")
                  : d.error === "PUSH_NOT_CONFIGURED"
                    ? L(lang, "מפתחות Push לא מוגדרים בשרת.", "Push keys are not configured on the server.")
                    : L(lang, `השליחה נכשלה${d.errors?.[0] ? `: ${d.errors[0]}` : ""}`, `Send failed${d.errors?.[0] ? `: ${d.errors[0]}` : ""}`);
              toast(msg, delivered ? "ok" : "error");
              syncPush({ repair: false }).then(applyReport).catch(() => {});
            }}
            className="mt-2 text-sm font-medium text-coral-strong"
          >
            {L(lang, "שליחת התראת בדיקה", "Send a test notification")}
          </button>
        )}
        <div className="mt-2 divide-y divide-line">
          <Toggle label={L(lang, "מאמן יוזם", "Proactive coach")} desc={L(lang, "פתיחת יום, סיכום ערב ותזכורות חכמות", "Morning brief, evening summary, smart nudges")} on={s.proactive_coaching_enabled === 1} onChange={(v) => set("proactive_coaching_enabled", v ? 1 : 0, "proactiveCoachingEnabled")} />
          <Toggle label={L(lang, "תזכורות תזונה", "Nutrition reminders")} on={s.nutrition_reminders === 1} onChange={(v) => set("nutrition_reminders", v ? 1 : 0, "nutritionReminders")} />
          <Toggle label={L(lang, "תזכורות אימון", "Workout reminders")} on={s.workout_reminders === 1} onChange={(v) => set("workout_reminders", v ? 1 : 0, "workoutReminders")} />
          <Toggle label={L(lang, "תזכורת מים", "Water reminder")} desc={L(lang, "אחר הצהריים, רק אם התחלת לרשום מים באותו יום", "Afternoons, only if you started logging water that day")} on={(s as { water_reminders?: number }).water_reminders !== 0} onChange={(v) => set("water_reminders" as never, (v ? 1 : 0) as never, "waterReminders")} />
          <Toggle label={L(lang, "תזכורת שקילה", "Weigh-in reminder")} desc={L(lang, "בבוקר, לכל היותר פעם בשבוע", "Mornings, at most weekly")} on={(s as { weigh_reminders?: number }).weigh_reminders !== 0} onChange={(v) => set("weigh_reminders" as never, (v ? 1 : 0) as never, "weighReminders")} />
          <Toggle label={L(lang, "בדיקה שבועית ושקילה", "Weekly check-in & weigh-in")} on={s.checkin_reminders === 1} onChange={(v) => set("checkin_reminders", v ? 1 : 0, "checkinReminders")} />
        </div>
        <label className="mt-3 block text-sm">
          <span className="mb-1 block text-xs text-muted">{L(lang, "יום הבדיקה השבועית (מדידות, שאלות קצרות וסיכום)", "Weekly check-in day (measurements, short questions, summary)")}</span>
          <select
            value={s.checkin_day ?? 0}
            onChange={(e) => set("checkin_day", Number(e.target.value), "checkinDay")}
            className="h-11 w-full rounded-[12px] border border-line bg-paper px-3"
            data-testid="checkin-day"
          >
            {(lang === "he" ? ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"] : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]).map((d, i) => (
              <option key={i} value={i}>
                {lang === "he" ? `יום ${d}` : d}
                {i === 0 ? L(lang, " (ברירת מחדל)", " (default)") : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="mt-3 block text-sm">
          <span className="mb-1 block text-xs text-muted">{L(lang, "שעת הבדיקה השבועית (ריק = שעה אחרי פתיחת היום)", "Weekly check-in time (empty = an hour after the morning brief)")}</span>
          <input
            type="time"
            value={(s as { checkin_time?: string | null }).checkin_time ?? ""}
            onChange={(e) => set("checkin_time" as never, (e.target.value || null) as never, "checkinTime")}
            className="ltr h-11 w-full rounded-[12px] border border-line bg-paper px-3"
            data-testid="checkin-time"
          />
        </label>
        <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
          {([
            ["morning_time", "morningTime", L(lang, "פתיחת יום", "Morning brief"), "08:00"],
            ["evening_time", "eveningTime", L(lang, "סיכום ערב", "Evening summary"), "21:00"],
            ["quiet_hours_start", "quietHoursStart", L(lang, "שקט מ-", "Quiet from"), "22:00"],
            ["quiet_hours_end", "quietHoursEnd", L(lang, "שקט עד", "Quiet until"), "07:00"],
          ] as const).map(([k, api, label, def]) => (
            <label key={k} className="block">
              <span className="mb-1 block text-xs text-muted">{label}</span>
              <input type="time" value={(s[k] as string | null | undefined) ?? def} onChange={(e) => set(k, e.target.value, api)} className="h-11 w-full rounded-[12px] border border-line bg-paper px-3 ltr" />
            </label>
          ))}
        </div>
        <div className="mt-4">
          <div className="mb-1.5 text-sm font-medium">{L(lang, "מקסימום התראות ביום", "Max notifications per day")}</div>
          <Segmented size="sm" value={String(s.max_daily_notifications ?? 3)} onChange={(v) => set("max_daily_notifications", Number(v), "maxDailyNotifications")} options={["1", "2", "3", "4", "5"].map((v) => ({ value: v, label: v }))} />
        </div>
        {notifications.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer font-medium text-muted">{L(lang, "היסטוריית התראות", "Notification history")}</summary>
            <ul className="mt-2 space-y-1.5">
              {notifications.map((n) => (
                <li key={n.id} className="flex justify-between gap-2 text-xs">
                  <span className="truncate">{n.title}</span>
                  <span className={`shrink-0 ${n.status === "SENT" ? "text-sage" : "text-muted"}`}>{n.status === "SENT" ? L(lang, "נשלחה", "sent") : n.status === "FAILED" ? L(lang, "נכשלה", "failed") : n.status === "NO_SUBSCRIPTION" ? L(lang, "אין מכשיר", "no device") : n.status}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Section>

      <Section icon={<Brain size={20} />} title={L(lang, "מה המאמן זוכר", "What your coach remembers")}>
        {memory.length === 0 ? (
          <p className="text-sm text-muted">{L(lang, "עוד אין פריטים. בשיחה אפשר לכתוב ״תזכור ש…״.", "Nothing yet. In chat, write \"remember that…\".")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {memory.map((m) => (
              <li key={m.id} className="flex items-start gap-2 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  {m.content}
                  {m.source === "assistant" && (
                    <span className="mt-0.5 block text-xs text-muted">
                      {m.approval === "auto_policy"
                        ? L(lang, "מהעוזרת · נשמר אוטומטית (לא אישרת ידנית)", "From your assistant · saved automatically (not approved by you)")
                        : m.approval === "user"
                          ? L(lang, "מהעוזרת · אישרת", "From your assistant · you approved")
                          : L(lang, "מהעוזרת", "From your assistant")}
                      {m.starts_at && m.starts_at > new Date().toISOString() ? L(lang, ` · מתחיל ${m.starts_at.slice(0, 10)}`, ` · starts ${m.starts_at.slice(0, 10)}`) : ""}
                      {m.expires_at ? L(lang, ` · בתוקף עד ${m.expires_at.slice(0, 10)}`, ` · until ${m.expires_at.slice(0, 10)}`) : ""}
                    </span>
                  )}
                </span>
                <button
                  aria-label={L(lang, "שכח", "Forget")}
                  onClick={async () => {
                    const r = await fetch(`/api/coach/memory/${m.id}`, { method: "DELETE" });
                    if (r.ok) setMemory((x) => x.filter((y) => y.id !== m.id));
                  }}
                  className="text-muted"
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section icon={<Utensils size={20} />} title={L(lang, "העדפות תזונה", "Food preferences")}>
        <label className="block">
          <span className="mb-1 block text-xs text-muted">{L(lang, "העדפות", "Preferences")}</span>
          <input value={prefs} onChange={(e) => setPrefs(e.target.value)} onBlur={() => prefs !== (profile.dietary_prefs ?? "") && save({ dietaryPrefs: prefs })} className="h-12 w-full rounded-[14px] border border-line bg-paper px-3" />
        </label>
        <label className="mt-3 block">
          <span className="mb-1 block text-xs text-muted">{L(lang, "אלרגיות / להימנע", "Allergies / avoid")}</span>
          <input value={allergies} onChange={(e) => setAllergies(e.target.value)} onBlur={() => allergies !== (profile.allergies ?? "") && save({ allergies })} className="h-12 w-full rounded-[14px] border border-line bg-paper px-3" />
        </label>
        <div className="mt-4">
          <div className="mb-1.5 text-sm font-medium">{L(lang, "יעד מים יומי", "Daily water goal")}</div>
          <Stepper value={s.water_goal_ml ?? 2500} step={250} min={500} max={6000} unit="ml" onChange={(v) => set("water_goal_ml", v, "waterGoalMl")} />
        </div>
      </Section>

      <Section icon={<Palette size={20} />} title={L(lang, "תצוגה ושפה", "Display & language")}>
        <div className="mb-3">
          <div className="mb-1.5 text-sm font-medium">{L(lang, "ערכת צבעים", "Theme")}</div>
          <Segmented value={(s.theme as "system") ?? "system"} onChange={(v) => set("theme", v, "theme")} options={[{ value: "system", label: L(lang, "אוטומטי", "Auto") }, { value: "light", label: L(lang, "בהיר", "Light") }, { value: "dark", label: L(lang, "כהה", "Dark") }]} />
        </div>
        <div>
          <div className="mb-1.5 text-sm font-medium">{L(lang, "שפה", "Language")}</div>
          <Segmented value={lang} onChange={(v) => save({ locale: v })} options={[{ value: "he", label: "עברית" }, { value: "en", label: "English" }]} />
        </div>
      </Section>

      <div className="grid gap-2">
        <Button variant="secondary" onClick={() => signOut({ callbackUrl: "/login" })}>
          <LogOut size={18} /> {L(lang, "התנתקות", "Log out")}
        </Button>
        <Button variant="ghost" className="text-bad" onClick={() => setDel(true)}>
          <Trash2 size={18} /> {L(lang, "מחיקת החשבון וכל הנתונים", "Delete account and all data")}
        </Button>
      </div>

      <Sheet open={editTargets} onClose={() => setEditTargets(false)} title={L(lang, "עריכת יעדים", "Edit targets")} closeLabel={L(lang, "סגירה", "Close")}>
        <div className="space-y-3">
          {([
            ["calories", L(lang, "קלוריות", "Calories"), 50],
            ["protein", L(lang, "חלבון (ג׳)", "Protein (g)"), 5],
            ["carbs", L(lang, "פחמימות (ג׳)", "Carbs (g)"), 5],
            ["fat", L(lang, "שומן (ג׳)", "Fat (g)"), 5],
          ] as const).map(([k, label, step]) => (
            <div key={k}>
              <div className="mb-1 text-sm">{label}</div>
              <Stepper value={t[k]} step={step} min={0} max={6000} onChange={(v) => setT({ ...t, [k]: v })} />
            </div>
          ))}
          <p className="text-xs text-muted ltr">{L(lang, "סכום מהמאקרו:", "From macros:")} {t.protein * 4 + t.carbs * 4 + t.fat * 9} kcal</p>
        </div>
        <Button
          size="lg"
          className="mt-4 w-full"
          onClick={async () => {
            const r = await fetch("/api/targets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(t) });
            if (r.status === 422) return toast(L(lang, "הקלוריות לא תואמות לסכום המאקרו", "Calories don't match the macros"), "error");
            if (!r.ok) return toast(L(lang, "לא נשמר", "Not saved"), "error");
            toast(L(lang, "היעדים עודכנו", "Targets updated"));
            setEditTargets(false);
            router.refresh();
          }}
        >
          {L(lang, "שמירה", "Save")}
        </Button>
      </Sheet>

      <Sheet open={del} onClose={() => setDel(false)} title={L(lang, "מחיקת חשבון", "Delete account")} closeLabel={L(lang, "סגירה", "Close")}>
        <p className="text-sm leading-relaxed">{L(lang, "כל הנתונים יימחקו לצמיתות: ארוחות, תמונות, אימונים, שקילות והשיחות עם המאמן. אי אפשר לשחזר.", "Everything is permanently deleted: meals, photos, workouts, weigh-ins and coach chats. This can't be undone.")}</p>
        {hasPassword ? (
          <>
            <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={L(lang, "הסיסמה שלך לאישור", "Your password to confirm")} className="mt-4 h-12 w-full rounded-[14px] border border-line bg-paper px-3" />
            <Button
              variant="danger"
              size="lg"
              className="mt-4 w-full"
              disabled={!pw}
              onClick={async () => {
                const r = await fetch("/api/account", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw, confirm: "DELETE" }) });
                if (r.status === 403) return toast(L(lang, "סיסמה שגויה", "Wrong password"), "error");
                if (r.status === 429) return toast(L(lang, "יותר מדי ניסיונות. נסה שוב בעוד 15 דקות.", "Too many attempts. Try again in 15 minutes."), "error");
                if (!r.ok) return toast(L(lang, "המחיקה נכשלה", "Delete failed"), "error");
                await signOut({ callbackUrl: "/signup" });
              }}
            >
              {L(lang, "מחיקה לצמיתות", "Delete permanently")}
            </Button>
          </>
        ) : reauth ? (
          <>
            <p className="mt-4 rounded-[12px] bg-sage-soft p-3 text-sm font-semibold text-sage" data-testid="reauth-ok">{L(lang, "אומת מחדש מול Google ✓", "Verified again with Google ✓")}</p>
            <Button
              variant="danger"
              size="lg"
              className="mt-4 w-full"
              onClick={async () => {
                const r = await fetch("/api/account", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ reauth, confirm: "DELETE" }) });
                if (r.status === 403) {
                  setReauth(null);
                  return toast(L(lang, "האימות פג תוקף. אמת שוב עם Google.", "Verification expired. Verify with Google again."), "error");
                }
                if (r.status === 429) return toast(L(lang, "יותר מדי ניסיונות. נסה שוב בעוד 15 דקות.", "Too many attempts. Try again in 15 minutes."), "error");
                if (!r.ok) return toast(L(lang, "המחיקה נכשלה", "Delete failed"), "error");
                await signOut({ callbackUrl: "/signup" });
              }}
            >
              {L(lang, "מחיקה לצמיתות", "Delete permanently")}
            </Button>
          </>
        ) : reauthProvider && !reauthDeleteOn ? (
          <>
            <p className="mt-4 rounded-[12px] bg-surface-2 p-3 text-sm" data-testid="delete-unavailable">{L(lang, "מחיקה של חשבון שנפתח עם Google עדיין לא זמינה: היא תיפתח אחרי שאימות מחדש מול Google יאושר. בינתיים אפשר לפנות לתמיכה. החשבון והנתונים לא השתנו.", "Deleting an account opened with Google isn't available yet; it opens once re-verification with Google is confirmed. Meanwhile, contact support. Nothing was changed.")}</p>
            <a href={`/api/oauth/google/start?mode=reauth`} data-testid="reauth-check" className="mt-3 flex h-11 w-full items-center justify-center rounded-[14px] border border-line bg-paper text-sm font-semibold">
              {L(lang, "בדיקת אימות מול Google (לא מוחקת)", "Check verification with Google (deletes nothing)")}
            </a>
          </>
        ) : reauthProvider ? (
          <>
            <p className="mt-4 text-sm text-muted">{L(lang, "לחשבון שלך אין סיסמה. כדי לאשר שזה באמת את/ה, Google צריך לאשר שהתחברת לחשבון ה-Google המקושר ב-10 הדקות האחרונות. אם לא התחברת לאחרונה: התנתק/י מ-Google בדפדפן הזה, התחבר/י שוב, ואז לחץ/י כאן.", "Your account has no password. Google must confirm you signed in to the linked Google account in the last 10 minutes. If you haven't: sign out of Google in this browser, sign in again, then tap here.")}</p>
            <a href={`/api/oauth/${reauthProvider}/start?mode=reauth`} data-testid="reauth-start" className="mt-4 flex h-12 w-full items-center justify-center rounded-[14px] border border-line bg-paper font-semibold">
              {reauthProvider === "google" ? L(lang, "אימות מחדש עם Google", "Verify again with Google") : L(lang, "אימות מחדש עם Apple", "Verify again with Apple")}
            </a>
          </>
        ) : (
          <p className="mt-4 text-sm text-muted">{L(lang, "לא נמצאה דרך לאמת את החשבון. פנה/י לתמיכה.", "No way to verify this account. Contact support.")}</p>
        )}
      </Sheet>
    </div>
  );
}
