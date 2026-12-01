"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/** Bottom sheet: the app's single overlay pattern (no pop-up dialogs). */
export function Sheet({
  open,
  onClose,
  title,
  children,
  closeLabel = "סגירה",
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  closeLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    setTimeout(() => ref.current?.querySelector<HTMLElement>("input, button, textarea, select")?.focus(), 50);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center" role="dialog" aria-modal="true">
      <button aria-label={closeLabel} className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={ref}
        className="animate-sheet relative w-full max-w-[560px] max-h-[88vh] overflow-y-auto rounded-t-hero bg-surface px-5 pt-3 pb-6 safe-bottom shadow-lift"
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-pill bg-line" />
        {title && (
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold">{title}</h2>
            <button onClick={onClose} aria-label={closeLabel} className="grid h-9 w-9 place-items-center rounded-full bg-surface-2 text-muted">
              <X size={18} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
