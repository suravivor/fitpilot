// The REAL push state of one device, from both sides. A toggle (or a browser subscription alone) is not proof:
// "on" means this browser holds a subscription made with the server's CURRENT key AND the server has it
// registered and not failing AND the server's key pair is valid. Everything else is a named, visible state.
export type PushState =
  | "on" // will receive
  | "off" // no subscription in this browser
  | "denied" // blocked in browser settings
  | "unsupported" // no service worker / PushManager (e.g. iPhone Safari outside "Add to Home Screen")
  | "not_configured" // server has no VAPID keys
  | "server_keys_invalid" // server keys present but not a matching pair → every send would fail
  | "server_missing" // browser has a subscription the server doesn't know (deleted after 404/410, or never saved)
  | "key_mismatch" // browser subscription made with an old server key → push services reject it
  | "failing"; // registered, but the last sends to it failed (failure_count ≥ 5)

export interface PushInputs {
  supported: boolean;
  permission: "granted" | "denied" | "default";
  hasBrowserSub: boolean;
  browserKeyMatchesServer: boolean | null; // null = unknown (browser did not expose the key)
  serverConfigured: boolean;
  serverKeysValid: boolean;
  serverDevice: "registered" | "failing" | "missing" | null;
}

export function realPushState(i: PushInputs): PushState {
  if (!i.supported) return "unsupported";
  if (!i.serverConfigured) return "not_configured";
  if (!i.serverKeysValid) return "server_keys_invalid";
  if (i.permission === "denied") return "denied";
  if (!i.hasBrowserSub) return "off";
  if (i.browserKeyMatchesServer === false) return "key_mismatch";
  if (i.serverDevice === "missing" || i.serverDevice === null) return "server_missing";
  if (i.serverDevice === "failing") return "failing";
  return "on";
}

/** States the client can repair by itself (permission already granted): re-subscribe and/or re-register. */
export const SELF_HEALING: PushState[] = ["server_missing", "key_mismatch"];
