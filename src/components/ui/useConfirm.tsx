"use client";
// In-app confirmation (promise-based), replacing window.confirm. Some browsers and in-app
// webviews suppress native dialogs and return "cancel" silently, so an action would do nothing.
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Sheet } from "./Sheet";
import { Button } from "./Button";

type Ask = { message: ReactNode; confirmLabel?: string; cancelLabel?: string };

export function useConfirm(): [(a: Ask) => Promise<boolean>, ReactNode] {
  const [ask, setAsk] = useState<Ask | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const confirm = useCallback((a: Ask) => {
    setAsk(a);
    return new Promise<boolean>((res) => (resolver.current = res));
  }, []);
  const done = useCallback((v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setAsk(null);
  }, []);
  const node = (
    <Sheet open={!!ask} onClose={() => done(false)}>
      <div data-testid="confirm-sheet">
        <p className="text-base leading-relaxed">{ask?.message}</p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <Button onClick={() => done(true)} data-testid="confirm-yes">{ask?.confirmLabel ?? "אישור"}</Button>
          <Button variant="secondary" onClick={() => done(false)}>{ask?.cancelLabel ?? "ביטול"}</Button>
        </div>
      </div>
    </Sheet>
  );
  return [confirm, node];
}
