"use client";
import { useEffect, useRef, useState } from "react";
import { Loader2, ScanLine } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import type { FoodLite } from "./types";

interface Detector {
  detect: (src: CanvasImageSource) => Promise<Array<{ rawValue: string }>>;
}

/**
 * Live barcode scanning where the browser supports BarcodeDetector
 * (Chrome/Android); everywhere else, typing the digits works the same.
 */
export default function BarcodeScanner({ lang, onFound, onMissing }: { lang: Lang; onFound: (f: FoodLite) => void; onMissing: (code: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState("");
  const [looking, setLooking] = useState(false);

  useEffect(() => {
    setSupported(typeof window !== "undefined" && "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia);
    return () => stop();
  }, []);

  function stop() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setScanning(false);
  }

  async function lookup(value: string) {
    const clean = value.replace(/\D/g, "");
    if (clean.length < 8) return toast(L(lang, "ברקוד צריך לכלול 8–14 ספרות", "A barcode has 8–14 digits"), "error");
    setLooking(true);
    try {
      const res = await fetch(`/api/foods/barcode?code=${clean}`);
      if (res.status === 404) {
        toast(L(lang, "המוצר לא נמצא. אפשר להוסיף אותו פעם אחת וזה יישמר.", "Product not found. Add it once and it's saved."), "error");
        onMissing(clean);
      } else if (res.ok) {
        const data = (await res.json()) as { food: FoodLite };
        onFound(data.food);
      } else throw new Error();
    } catch {
      toast(L(lang, "החיפוש נכשל. נסה שוב.", "Lookup failed. Try again."), "error");
    } finally {
      setLooking(false);
    }
  }

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setScanning(true);
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();
      const Ctor = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
      const det = new Ctor({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
      const loop = async () => {
        if (!streamRef.current) return;
        try {
          const found = await det.detect(video);
          if (found[0]?.rawValue) {
            stop();
            setCode(found[0].rawValue);
            await lookup(found[0].rawValue);
            return;
          }
        } catch {}
        setTimeout(loop, 250);
      };
      loop();
    } catch {
      stop();
      toast(L(lang, "אין גישה למצלמה. אפשר להקליד את הברקוד.", "No camera access. Type the barcode instead."), "error");
    }
  }

  return (
    <div>
      {supported && (
        <div className="mb-4 overflow-hidden rounded-card bg-ink">
          {scanning ? (
            <div className="relative">
              <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full object-cover" />
              <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-coral shadow-[0_0_12px_rgb(var(--coral))]" />
              <button onClick={stop} className="absolute bottom-3 start-1/2 -translate-x-1/2 rounded-pill bg-surface px-4 py-2 text-sm font-medium rtl:translate-x-1/2">
                {L(lang, "עצור", "Stop")}
              </button>
            </div>
          ) : (
            <button onClick={start} className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 text-paper">
              <ScanLine size={40} />
              <span className="font-semibold">{L(lang, "סריקת ברקוד במצלמה", "Scan with camera")}</span>
            </button>
          )}
        </div>
      )}
      {!supported && supported !== null && (
        <p className="mb-3 text-sm text-muted">{L(lang, "הדפדפן הזה לא תומך בסריקה חיה — אפשר להקליד את המספר שמתחת לברקוד.", "This browser can't scan live — type the number under the barcode.")}</p>
      )}
      <div className="flex gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="7290000000000" className="h-12 min-w-0 flex-1 rounded-[14px] border border-line bg-surface px-3 text-center tracking-widest ltr" />
        <Button onClick={() => lookup(code)} disabled={looking || code.length < 8}>
          {looking ? <Loader2 size={18} className="animate-spin" /> : L(lang, "חיפוש", "Look up")}
        </Button>
      </div>
      <p className="mt-3 text-xs text-muted">{L(lang, "המידע מגיע מ-Open Food Facts (© Open Food Facts contributors, ODbL), מאגר פתוח שלא נבדק על ידינו. בדוק מול התווית. מוצר שנסרק נשמר אצלך בלבד.", "Data from Open Food Facts (© Open Food Facts contributors, ODbL), an open database we haven't verified. Check against the label. Scanned products are saved for you only.")}</p>
    </div>
  );
}
