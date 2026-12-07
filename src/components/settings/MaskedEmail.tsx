"use client";
import { useEffect, useState } from "react";
import { maskEmail } from "@/lib/privacy";

/** Account email, masked by default; "הצג" reveals it for 10 seconds or until leaving the screen. */
export default function MaskedEmail({ email, lang }: { email: string; lang: "he" | "en" }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(false), 10_000);
    return () => clearTimeout(t);
  }, [shown]);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="ltr" data-testid="account-email">{shown ? email : maskEmail(email)}</span>
      <button type="button" onClick={() => setShown((v) => !v)} className="text-xs font-medium text-coral-strong underline" aria-pressed={shown}>
        {shown ? (lang === "he" ? "הסתר" : "Hide") : lang === "he" ? "הצג" : "Show"}
      </button>
    </span>
  );
}
