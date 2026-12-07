"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, ScanLine } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import type { FoodLite } from "./types";

interface Detector {
  detect: (src: CanvasImageSource) => Promise<Array<{ rawValue: string }>>;
}

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"];

/**
 * The browser's own BarcodeDetector where it exists (Chrome/Android). Elsewhere (iPhone Safari) the same API from
 * the ZXing WebAssembly decoder, loaded only on demand and served by FitPilot itself (/zxing/, no outside CDN).
 */
export async function getDetector(): Promise<Detector> {
  const w = window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector };
  if (w.BarcodeDetector) return new w.BarcodeDetector({ formats: FORMATS });
  const mod = await import("barcode-detector/ponyfill");
  mod.prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? "/zxing/zxing_reader.wasm" : prefix + path) } });
  return new mod.BarcodeDetector({ formats: FORMATS as never }) as unknown as Detector;
}

interface ProductInfo { brand: string | null; packageSize: string | null; updatedAt: string | null; source: string | null }

/**
 * Live scanning on every phone with a camera (native detector or the WebAssembly fallback), a photo of the
 * barcode as a second way, and typing the digits as the last one.
 */
export default function BarcodeScanner({ lang, onFound, onMissing }: { lang: Lang; onFound: (f: FoodLite) => void; onMissing: (code: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState("");
  const [looking, setLooking] = useState(false);
  const [info, setInfo] = useState<{ name: string; p: ProductInfo } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSupported(typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia);
    return () => stop();
  }, []);

  async function fromPhoto(file: File | undefined) {
    if (!file) return;
    setLooking(true);
    try {
      const det = await getDetector();
      const bmp = await createImageBitmap(file);
      const found = await det.detect(bmp);
      if (found[0]?.rawValue) {
        setCode(found[0].rawValue);
        setLooking(false);
        await lookup(found[0].rawValue);
      } else toast(L(lang, "לא זוהה ברקוד בתמונה. נסה מקרוב ובאור טוב, או הקלד את המספר.", "No barcode found in the photo. Try closer, in good light, or type the number."), "error");
    } catch {
      toast(L(lang, "לא הצלחנו לקרוא את התמונה. אפשר להקליד את המספר.", "Couldn't read the photo. Type the number instead."), "error");
    } finally {
      setLooking(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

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
        const data = (await res.json()) as { food: FoodLite; product?: ProductInfo };
        if (data.product) setInfo({ name: data.food.name, p: data.product });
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
      const det = await getDetector();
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
        <p className="mb-3 text-sm text-muted">{L(lang, "אין גישה למצלמה בדפדפן הזה. אפשר לצלם את הברקוד או להקליד את המספר שמתחתיו.", "No live camera here. Take a photo of the barcode or type the number under it.")}</p>
      )}
      <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => fromPhoto(e.target.files?.[0])} data-testid="barcode-photo" />
      <button onClick={() => fileRef.current?.click()} disabled={looking} className="mb-3 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] border border-line bg-surface text-sm font-semibold">
        <Camera size={18} /> {L(lang, "צילום הברקוד", "Photo of the barcode")}
      </button>
      <div className="flex gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="7290000000000" className="h-12 min-w-0 flex-1 rounded-[14px] border border-line bg-surface px-3 text-center tracking-widest ltr" />
        <Button onClick={() => lookup(code)} disabled={looking || code.length < 8}>
          {looking ? <Loader2 size={18} className="animate-spin" /> : L(lang, "חיפוש", "Look up")}
        </Button>
      </div>
      {info && (info.p.brand || info.p.packageSize || info.p.updatedAt) && (
        <p className="mt-3 rounded-[12px] bg-surface-2 p-3 text-xs" data-testid="product-info">
          <b>{info.name}</b>
          {info.p.brand ? ` · ${L(lang, "מותג", "Brand")}: ${info.p.brand}` : ""}
          {info.p.packageSize ? ` · ${L(lang, "גודל אריזה", "Pack size")}: ${info.p.packageSize}` : ""}
          {info.p.updatedAt ? ` · ${L(lang, "עודכן במאגר", "Updated in source")}: ${info.p.updatedAt.split("-").reverse().join("/")}` : ""}
        </p>
      )}
      <p className="mt-3 text-xs text-muted">{L(lang, "המידע מגיע מ-Open Food Facts (© Open Food Facts contributors, ODbL), מאגר פתוח שלא נבדק על ידינו. בדוק מול התווית. מוצר שנסרק נשמר אצלך בלבד.", "Data from Open Food Facts (© Open Food Facts contributors, ODbL), an open database we haven't verified. Check against the label. Scanned products are saved for you only.")}</p>
    </div>
  );
}
