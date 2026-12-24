"use client";
// FitPilot's own consent screen for an OAuth / MCP client. Shows who asks, where the answer goes, and the minimal
// default permissions in plain words. Approve → a one-time code to that exact address; deny → nothing is shared.
import { useState } from "react";
import { Button } from "../ui/Button";
import { permissionSummary } from "./OneClickConnect";

type Params = { client_id: string; redirect_uri: string; code_challenge: string; code_challenge_method: string; response_type: string; state: string | null };

export default function OAuthConsent({ clientName, redirectHost, scopes, params }: { clientName: string; redirectHost: string; scopes: string[]; params: Params }) {
  const [busy, setBusy] = useState<null | "approve" | "deny">(null);
  const [err, setErr] = useState<string | null>(null);
  async function decide(decision: "approve" | "deny") {
    setBusy(decision);
    setErr(null);
    const r = await fetch("/api/oauth/authorize", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision, ...params }) }).catch(() => null);
    const d = (await r?.json().catch(() => ({}))) as { redirect?: string; error?: string };
    if (r?.ok && d.redirect) {
      window.location.href = d.redirect;
      return;
    }
    setBusy(null);
    setErr("לא הצלחנו להשלים את החיבור. נסו שוב מהאפליקציה של העוזרת.");
  }
  return (
    <main className="mx-auto max-w-[460px] p-6" dir="rtl" data-testid="oauth-consent">
      <h1 className="text-xl font-bold">{clientName} מבקשת להתחבר ל-FitPilot</h1>
      <p className="mt-1 text-sm text-muted">אחרי האישור תחזרו אל: <span className="ltr font-mono">{redirectHost}</span></p>
      <ul className="mt-4 list-disc space-y-1.5 ps-5 text-sm" data-testid="oauth-perms">
        {permissionSummary(scopes).map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted">זה אותו סוג חיבור כמו בלחיצה אחת: אפשר לנתק אותו מיד בהגדרות ← עוזרות AI, וכל פעולה שלו מתועדת.</p>
      {err && <p className="mt-3 text-sm text-bad">{err}</p>}
      <div className="mt-5 grid gap-2">
        <Button size="lg" disabled={!!busy} onClick={() => decide("approve")} data-testid="oauth-approve">
          {busy === "approve" ? "מחבר…" : "אישור וחיבור"}
        </Button>
        <Button size="lg" variant="secondary" disabled={!!busy} onClick={() => decide("deny")} data-testid="oauth-deny">
          ביטול
        </Button>
      </div>
    </main>
  );
}
