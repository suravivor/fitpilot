// Browser side of push: one function that finds out the REAL state of this device and repairs what it can
// without asking the user again (permission already granted): a subscription made with an old server key is
// replaced, a subscription the server lost is registered again, and — only for a user who turned push on
// before (local "wanted" flag) — a missing subscription is re-created. Used by Settings and on every app load.
import { realPushState, SELF_HEALING, type PushState } from "./state";

export const WANTED_KEY = "fp_push_wanted";
const LAST_SYNC_KEY = "fp_push_synced_at";

export function urlB64ToUint8Array(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function sameKey(a: ArrayBuffer | null | undefined, b64: string | null): boolean | null {
  if (!a || !b64) return null;
  const x = new Uint8Array(a);
  const y = urlB64ToUint8Array(b64);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

const safeLocal = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

export function setPushWanted(on: boolean) {
  safeLocal.set(WANTED_KEY, on ? "1" : "0");
}

export interface PushReport {
  state: PushState;
  endpoint: string | null;
  repaired: Array<"resubscribed" | "reregistered" | "recreated">;
  diag: { thisDevice: "registered" | "failing" | "missing" | null; lastSuccessAt: string | null; lastNotification: { status: string; error: string | null; createdAt: string } | null } | null;
}

async function status(endpoint: string | null) {
  const r = await fetch("/api/push/status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint }) });
  if (!r.ok) throw new Error(`status ${r.status}`);
  return (await r.json()) as {
    serverConfigured: boolean;
    serverKeysValid: boolean;
    publicKey: string | null;
    thisDevice: "registered" | "failing" | "missing" | null;
    lastSuccessAt: string | null;
    lastNotification: { status: string; error: string | null; createdAt: string } | null;
  };
}

async function register(sub: PushSubscription) {
  const r = await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
  return r.ok;
}

/**
 * @param opts.repair  try to fix self-healing states (default true)
 * @param opts.create  create a subscription if there is none (only with permission granted)
 */
export async function syncPush(opts: { repair?: boolean; create?: boolean } = {}): Promise<PushReport> {
  const repair = opts.repair ?? true;
  const supported = typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof window !== "undefined" && "PushManager" in window && "Notification" in window;
  const repaired: PushReport["repaired"] = [];
  if (!supported) return { state: "unsupported", endpoint: null, repaired, diag: null };
  const permission = Notification.permission as "granted" | "denied" | "default";
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
  let sub = await reg.pushManager.getSubscription();
  let st = await status(sub?.endpoint ?? null);
  const keyOk = () => sameKey(sub?.options?.applicationServerKey, st.publicKey);
  const canSubscribe = repair && permission === "granted" && st.serverConfigured && st.serverKeysValid && !!st.publicKey;

  // Old server key → unsubscribe and subscribe again with the current one (no prompt: permission is granted).
  if (sub && keyOk() === false && canSubscribe) {
    const old = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    await fetch("/api/push/subscribe", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: old }) }).catch(() => {});
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(st.publicKey!) });
    if (await register(sub)) repaired.push("resubscribed");
    st = await status(sub.endpoint);
  }
  // No subscription, but the user turned push on before (or asked now) → re-create it.
  if (!sub && canSubscribe && (opts.create || safeLocal.get(WANTED_KEY) === "1")) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(st.publicKey!) });
    if (await register(sub)) repaired.push("recreated");
    st = await status(sub.endpoint);
  }
  // The server doesn't know this browser's subscription (deleted after 404/410, or never saved) → register it again.
  if (sub && repair && st.thisDevice === "missing" && keyOk() !== false) {
    if (await register(sub)) repaired.push("reregistered");
    st = await status(sub.endpoint);
  }
  const state = realPushState({
    supported,
    permission,
    hasBrowserSub: !!sub,
    browserKeyMatchesServer: sub ? keyOk() : null,
    serverConfigured: st.serverConfigured,
    serverKeysValid: st.serverKeysValid,
    serverDevice: st.thisDevice,
  });
  safeLocal.set(LAST_SYNC_KEY, String(Date.now()));
  return { state, endpoint: sub?.endpoint ?? null, repaired, diag: { thisDevice: st.thisDevice, lastSuccessAt: st.lastSuccessAt, lastNotification: st.lastNotification } };
}

/** Background check on app load: at most every 6 hours, only for users who turned push on. */
export function shouldBackgroundSync(now = Date.now()): boolean {
  if (safeLocal.get(WANTED_KEY) !== "1") return false;
  const last = Number(safeLocal.get(LAST_SYNC_KEY) ?? 0);
  return !last || now - last > 6 * 3600_000;
}

export { SELF_HEALING };
