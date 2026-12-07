"use client";
// Finishes "Sign in with Google/Apple": exchanges the one-time ticket from the URL fragment for the normal session.
import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";

export default function OAuthFinish() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const t = h.get("t");
    const fresh = h.get("new") === "1"; // a new account goes straight to onboarding
    history.replaceState(null, "", "/login/oauth"); // drop the ticket from the address bar
    if (!t) { setFailed(true); return; }
    signIn("oauth-ticket", { ticket: t, redirect: false }).then((r) => {
      if (r?.ok && !r.error) window.location.replace(fresh ? "/onboarding" : "/");
      else setFailed(true);
    });
  }, []);
  return (
    <main dir="rtl" className="mx-auto grid min-h-screen max-w-sm place-items-center p-6 text-center">
      {failed ? (
        <div>
          <p className="font-bold">ההתחברות לא הושלמה</p>
          <p className="mt-2 text-sm text-muted">הקישור פג או כבר נוצל. אפשר לנסות שוב מעמוד ההתחברות.</p>
          <a href="/login" className="mt-4 inline-block font-semibold text-coral-strong">לעמוד ההתחברות</a>
        </div>
      ) : (
        <p className="text-muted">מתחבר…</p>
      )}
    </main>
  );
}
