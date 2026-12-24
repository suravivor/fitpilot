"use client";
// Opened on the phone by scanning the one-click QR. Reads the one-time code from the URL fragment, builds the same
// prefilled WhatsApp message as the app, and opens WhatsApp. Nothing is sent to FitPilot from this page.
import { useEffect, useState } from "react";
import { normalizeCode } from "@/lib/connect/code-format";
import { pairingMessage, whatsappLink } from "@/lib/connect/activation";

export function codeFromHash(hash: string): string | null {
  const n = normalizeCode(decodeURIComponent(hash.replace(/^#/, "")));
  return n ? `${n.slice(0, 4)}-${n.slice(4)}` : null;
}

export default function QrLanding({ phone }: { phone: string | null }) {
  const [link, setLink] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const code = codeFromHash(window.location.hash);
    if (!code) return setBad(true);
    const url = whatsappLink(pairingMessage(window.location.origin, code), phone);
    setLink(url);
    window.location.href = url;
  }, [phone]);
  return (
    <main className="mx-auto max-w-[420px] p-6 text-center" dir="rtl">
      <h1 className="text-xl font-bold">חיבור FitPilot לעוזרת</h1>
      {bad ? (
        <p className="mt-3 text-sm">הקישור לא תקין או חסר בו הקוד. צרו קוד חדש באפליקציה.</p>
      ) : (
        <>
          <p className="mt-3 text-sm">פותחים את WhatsApp עם ההודעה מוכנה…</p>
          {link && (
            <a href={link} className="mt-4 flex min-h-12 items-center justify-center rounded-[14px] bg-coral-strong px-4 font-semibold text-on-coral" data-testid="qr-open">
              פתיחת WhatsApp
            </a>
          )}
        </>
      )}
    </main>
  );
}
