/* FitPilot service worker — push notifications + "add to home screen".
   Deliberately does NOT cache pages: health data must always be fresh. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = { title: "FitPilot", body: "יש לך הודעה חדשה מהמאמן", url: "/coach", tag: "coach" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch (_) {}
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      renotify: false,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-72.png",
      dir: "auto",
      lang: "he",
      data: { url: data.url || "/", nid: data.nid || null, eid: data.eid || null },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  const url = new URL(d.url || "/", self.location.origin).href;
  // Record "opened" (Push reliability report). Same-origin, the user's own session cookie; never blocks navigation.
  const opened = d.nid
    ? fetch("/api/push/opened", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ nid: d.nid }) }).catch(() => {})
    : Promise.resolve();
  event.waitUntil(Promise.all([opened, self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && "focus" in c) {
          c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })])
  );
});

// The browser rotated or expired the subscription. Without this the server keeps the dead endpoint (→ 410 →
// deleted) and never learns the new one: notifications stop silently. Re-subscribe with the server's CURRENT key
// and register the new endpoint (same-origin, the user's own session cookie); drop the old one.
function b64ToBytes(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
self.addEventListener("pushsubscriptionchange", (event) => {
  const oldEndpoint = event.oldSubscription ? event.oldSubscription.endpoint : null;
  event.waitUntil(
    (async () => {
      let sub = event.newSubscription || null;
      if (!sub) {
        const r = await fetch("/api/push/public-key", { credentials: "same-origin" });
        const { publicKey } = r.ok ? await r.json() : { publicKey: null };
        if (!publicKey) return;
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
      }
      await fetch("/api/push/subscribe", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      if (oldEndpoint && oldEndpoint !== sub.endpoint) {
        await fetch("/api/push/subscribe", { method: "DELETE", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: oldEndpoint }) });
      }
    })().catch(() => {})
  );
});
