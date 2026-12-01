"use client";
import { useEffect, useState } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";

type ToastMsg = { id: number; text: string; kind: "ok" | "error" };

/** Fire-and-forget toast from anywhere on the client. */
export function toast(text: string, kind: "ok" | "error" = "ok") {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("fp-toast", { detail: { text, kind } }));
}

export function ToastHost() {
  const [items, setItems] = useState<ToastMsg[]>([]);
  useEffect(() => {
    let n = 0;
    const onToast = (e: Event) => {
      const { text, kind } = (e as CustomEvent).detail as { text: string; kind: "ok" | "error" };
      const id = ++n;
      setItems((s) => [...s.slice(-2), { id, text, kind }]);
      setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 3200);
    };
    window.addEventListener("fp-toast", onToast);
    return () => window.removeEventListener("fp-toast", onToast);
  }, []);
  return (
    <div aria-live="polite" className="fixed inset-x-0 top-3 z-[70] flex flex-col items-center gap-2 px-4 pointer-events-none">
      {items.map((t) => (
        <div
          key={t.id}
          className={`animate-pop pointer-events-auto flex items-center gap-2 rounded-pill px-4 py-2.5 text-sm font-medium shadow-lift ${
            t.kind === "ok" ? "bg-ink text-paper" : "bg-bad text-white"
          }`}
        >
          {t.kind === "ok" ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          {t.text}
        </div>
      ))}
    </div>
  );
}
