"use client";
import { useEffect } from "react";
import { shouldBackgroundSync, syncPush } from "@/lib/push/client";

/**
 * Registers the service worker (push notifications + installable app) and, for a user who turned push on,
 * checks every few hours that this device can REALLY receive: re-registers a subscription the server lost,
 * replaces one made with an old server key, re-creates a lost one (permission already granted — no prompt).
 */
export default function SwRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then(() => (shouldBackgroundSync() ? syncPush({ repair: true }) : null))
      .catch(() => {});
  }, []);
  return null;
}
