"use client";
import { similarEntries, type DayMeal } from "@/lib/food/duplicates";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, Check, ImagePlus, Mic, RotateCw, X, ZoomIn } from "lucide-react";
import { L, newRequestId, type Lang } from "@/lib/i18n-inline";
import { Pilot } from "../ui/Pilot";
import { Button, ButtonLink } from "../ui/Button";
import { toast } from "../ui/Toast";
import { useConfirm } from "../ui/useConfirm";
import MealReview, { type Analysis, type ReviewSubmitItem } from "./MealReview";
import { photoConsent } from "@/lib/connect/consent-text";

type Target = { id: string; name: string; always: boolean };
import { slotNow, type Slot } from "./types";

type Stage =
  | { s: "pick" }
  | { s: "preview" }
  | { s: "portion" }
  | { s: "analyzing" }
  | { s: "review"; analysis: Analysis; photoId: string | null; via: "photo" | "text" }
  | { s: "failed"; reason: "ANALYSIS_FAILED" | "NOT_FOOD" | "NETWORK" | "DAILY_LIMIT" }
  | { s: "describe" }
  | { s: "saved"; totals: { calories: number; protein: number }; mealCalories: number };

// Workers Free: each request has 10 ms CPU, and the server base64-encodes the
// photo for the vision model. 1024px still exceeds what the vision models see
// (Gemma works at ~896px), so food recognition is not meaningfully affected.
const MAX_SIDE = 1024;

/** Asked BEFORE the estimate: whose plate it is and how much of it was eaten. The estimate is scaled by it. */
export type Serving = "personal" | "shared";
export const PORTIONS: Array<{ value: number; he: string; en: string }> = [
  { value: 1, he: "שלם", en: "All" },
  { value: 0.5, he: "חצי", en: "Half" },
  { value: 1 / 3, he: "שליש", en: "A third" },
];
const TARGET_BYTES = 350 * 1024;

async function processImage(img: HTMLImageElement, rotation: number, zoom: number): Promise<Blob> {
  const rad = (rotation * Math.PI) / 180;
  const sw = img.naturalWidth / zoom;
  const sh = img.naturalHeight / zoom;
  const sx = (img.naturalWidth - sw) / 2;
  const sy = (img.naturalHeight - sh) / 2;
  const swapped = rotation % 180 !== 0;
  const outW0 = swapped ? sh : sw;
  const outH0 = swapped ? sw : sh;
  const scale = Math.min(1, MAX_SIDE / Math.max(outW0, outH0));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(outW0 * scale);
  canvas.height = Math.round(outH0 * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(rad);
  const dw = sw * scale;
  const dh = sh * scale;
  ctx.drawImage(img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  const encode = (q: number) => new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", q));
  const first = await encode(0.8);
  return first.size <= TARGET_BYTES ? first : encode(0.65);
}

export default function PhotoFlow({ lang, slot }: { lang: Lang; slot: Slot | null }) {
  const router = useRouter();
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [stage, setStage] = useState<Stage>({ s: "pick" });
  const [src, setSrc] = useState<string | null>(null);
  const [processedUrl, setProcessedUrl] = useState<string | null>(null);
  const [rotation, setRotation] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [ask, confirmNode] = useConfirm();
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [serving, setServing] = useState<Serving>("personal");
  const [portion, setPortion] = useState(1);
  // Send to the connected assistant: only with explicit consent (the sheet) or a standing "always".
  const [targets, setTargets] = useState<Target[]>([]);
  const [share, setShare] = useState<{ tokenId: string; consent: "once" | "always" | null } | null>(null);
  const [consentFor, setConsentFor] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/photo-shares/targets", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ targets?: Target[] }>) : { targets: [] as Target[] }))
      .then((d: { targets?: Target[] }) => {
        const t = d.targets ?? [];
        setTargets(t);
        const always = t.find((x) => x.always);
        if (always) setShare({ tokenId: always.id, consent: null });
      })
      .catch(() => {});
  }, []);
  const shareTarget = share ? targets.find((t) => t.id === share.tokenId) ?? null : null;
  const initialSlot = slot ?? slotNow();

  useEffect(() => {
    if (window.location.hash === "#describe" || sessionStorage.getItem("fp-describe")) {
      sessionStorage.removeItem("fp-describe");
      setStage({ s: "describe" });
    }
  }, []);

  useEffect(() => () => {
    if (src) URL.revokeObjectURL(src);
    if (processedUrl) URL.revokeObjectURL(processedUrl);
  }, [src, processedUrl]);

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (src) URL.revokeObjectURL(src);
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setSrc(url);
      setRotation(0);
      setZoom(1);
      setStage({ s: "preview" });
    };
    img.onerror = () => toast(L(lang, "לא הצלחתי לפתוח את התמונה. נסה תמונה אחרת.", "Couldn't open that image. Try another one."), "error");
    img.src = url;
  }

  async function analyze() {
    if (!imgRef.current) return;
    setStage({ s: "analyzing" });
    try {
      const blob = await processImage(imgRef.current, rotation, zoom);
      if (processedUrl) URL.revokeObjectURL(processedUrl);
      setProcessedUrl(URL.createObjectURL(blob));
      if (share) {
        // Sent alongside the in-app estimate; the assistant's answer comes back later as a proposal to approve.
        const sf = new FormData();
        sf.append("photo", blob, "meal.jpg");
        sf.append("tokenId", share.tokenId);
        sf.append("mealSlot", initialSlot);
        sf.append("serving", serving);
        sf.append("portion", String(portion));
        if (share.consent) sf.append("consent", share.consent);
        fetch("/api/photo-shares", { method: "POST", body: sf })
          .then((r) => toast(r.ok ? L(lang, `נשלח ל${shareTarget?.name ?? "עוזרת"}. ההצעה שלה תגיע לאישורך.`, "Sent to your assistant.") : L(lang, "השליחה לעוזרת נכשלה. ההערכה כאן ממשיכה כרגיל.", "Couldn't send to the assistant."), r.ok ? undefined : "error"))
          .catch(() => {});
        if (share.consent === "once") setShare(null); // "once" means this photo only
      }
      const fd = new FormData();
      fd.append("photo", blob, "meal.jpg");
      fd.append("serving", serving);
      fd.append("portion", String(portion));
      const res = await fetch("/api/meal-photo", { method: "POST", body: fd });
      if (res.status === 429) return setStage({ s: "failed", reason: "DAILY_LIMIT" });
      if (!res.ok) return setStage({ s: "failed", reason: "NETWORK" });
      const data = (await res.json()) as { status: string; photoId: string; analysis?: Analysis };
      if (data.status === "OK" && data.analysis) setStage({ s: "review", analysis: data.analysis, photoId: data.photoId, via: "photo" });
      else setStage({ s: "failed", reason: data.status === "NOT_FOOD" ? "NOT_FOOD" : "ANALYSIS_FAILED" });
    } catch {
      setStage({ s: "failed", reason: "NETWORK" });
    }
  }

  async function describe() {
    if (text.trim().length < 2) return;
    setStage({ s: "analyzing" });
    try {
      const res = await fetch("/api/meal-text", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      if (!res.ok) return setStage({ s: "failed", reason: "NETWORK" });
      const data = (await res.json()) as { analysis: Analysis };
      if (!data.analysis.items.length) {
        toast(L(lang, "לא זיהיתי מאכלים בתיאור. נסה לפרט יותר.", "No foods recognised. Try adding detail."), "error");
        return setStage({ s: "describe" });
      }
      setStage({ s: "review", analysis: data.analysis, photoId: null, via: "text" });
    } catch {
      setStage({ s: "failed", reason: "NETWORK" });
    }
  }

  function listen() {
    const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Ctor) {
      toast(L(lang, "הדפדפן לא תומך בהקלטה קולית. אפשר להקליד.", "Voice input isn't supported here. You can type instead."), "error");
      return;
    }
    const rec = new Ctor();
    rec.lang = lang === "he" ? "he-IL" : "en-US";
    rec.interimResults = false;
    rec.onresult = (e) => setText((t) => (t ? t + ", " : "") + e.results[0][0].transcript);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  }

  async function submit(items: ReviewSubmitItem[], mealSlot: Slot) {
    if (stage.s !== "review") return;
    // Same non-blocking duplicate rule as the diary (task 2.4).
    try {
      const day = (await (await fetch("/api/meals", { cache: "no-store" })).json()) as { meals?: DayMeal[] };
      const hits = similarEntries(items.map((i) => ({ foodId: (i as { foodId?: string | null }).foodId ?? null, name: i.name })), day.meals ?? [], mealSlot);
      if (hits.length && !(await ask({ message: L(lang, `כבר נרשם היום ${[...new Set(hits.map((h) => h.name))].join(", ")}. להוסיף בכל זאת?`, "Already logged today. Add anyway?"), confirmLabel: L(lang, "הוספה בכל זאת", "Add anyway") }))) return;
    } catch {
      /* never block saving because the check failed */
    }
    setBusy(true);
    try {
      const payloadItems = items.map((i) => ({ ...i, unit: "g" }));
      const res =
        stage.via === "photo" && stage.photoId
          ? await fetch("/api/meal-photo/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ photoId: stage.photoId, mealSlot, items: payloadItems }) })
          : await fetch("/api/meals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientRequestId: newRequestId(), mealSlot, source: "TEXT_AI", items: payloadItems }) });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { meal: { items: Array<{ calories_kcal: number }> }; totals: { calories: number; protein: number } };
      setStage({ s: "saved", totals: data.totals, mealCalories: Math.round(data.meal.items.reduce((a, i) => a + i.calories_kcal, 0)) });
      router.refresh();
    } catch {
      toast(L(lang, "השמירה לא הצליחה. שום דבר לא נמחק — אפשר לנסות שוב.", "Saving failed. Nothing was lost — try again."), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-[520px] px-4 pb-10 pt-[max(env(safe-area-inset-top),16px)]">
      {confirmNode}
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-extrabold">{stage.s === "review" ? L(lang, "בדיקה ואישור", "Review & confirm") : L(lang, "צילום ארוחה", "Snap a meal")}</h1>
        <Link href="/nutrition" aria-label={L(lang, "סגירה", "Close")} className="grid h-10 w-10 place-items-center rounded-full bg-surface shadow-lift">
          <X size={20} />
        </Link>
      </header>

      <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFile} />
      <input ref={galRef} type="file" accept="image/*" className="hidden" onChange={onFile} />

      {stage.s === "pick" && (
        <div className="animate-rise">
          <button onClick={() => camRef.current?.click()} className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-hero bg-coral-strong text-on-coral shadow-lift active:scale-[.99]">
            <Camera size={44} strokeWidth={1.8} />
            <span className="text-lg font-bold">{L(lang, "פתח מצלמה", "Open camera")}</span>
            <span className="text-sm opacity-85">{L(lang, "צלם מלמעלה, כשכל הצלחת בתמונה", "Shoot from above with the whole plate in frame")}</span>
          </button>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button onClick={() => galRef.current?.click()} className="flex h-14 items-center justify-center gap-2 rounded-card bg-surface font-medium shadow-lift">
              <ImagePlus size={20} /> {L(lang, "מהגלריה", "From gallery")}
            </button>
            <button onClick={() => setStage({ s: "describe" })} className="flex h-14 items-center justify-center gap-2 rounded-card bg-surface font-medium shadow-lift">
              <Mic size={20} /> {L(lang, "לתאר במילים", "Describe it")}
            </button>
          </div>
          <div className="mt-6 flex gap-3 rounded-card bg-sage-soft p-4">
            <Pilot size={38} mood="happy" className="shrink-0" />
            <p className="text-sm leading-relaxed">
              {L(lang, "אזהה כל רכיב בנפרד ואעריך כמויות. את הערכים התזונתיים אני מחשב ממאגר המזון — ותמיד תוכל לתקן לפני השמירה.", "I'll identify each item and estimate amounts. Nutrition values come from the food database — and you can fix anything before saving.")}
            </p>
          </div>
        </div>
      )}

      {stage.s === "preview" && src && (
        <div className="animate-rise">
          <div className="relative aspect-square w-full overflow-hidden rounded-hero bg-ink">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt="" className="h-full w-full object-cover transition" style={{ transform: `rotate(${rotation}deg) scale(${zoom})` }} />
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button onClick={() => setRotation((r) => (r + 90) % 360)} className="flex h-12 items-center gap-2 rounded-[14px] bg-surface px-4 font-medium shadow-lift">
              <RotateCw size={18} /> {L(lang, "סיבוב", "Rotate")}
            </button>
            <label className="flex h-12 flex-1 items-center gap-2 rounded-[14px] bg-surface px-3 shadow-lift">
              <ZoomIn size={18} className="shrink-0 text-muted" />
              <span className="sr-only">{L(lang, "חיתוך", "Crop")}</span>
              <input type="range" min={1} max={2.5} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-full accent-[rgb(var(--coral))]" />
            </label>
          </div>
          <div className="mt-5 grid grid-cols-[1fr_2fr] gap-3">
            <Button variant="secondary" size="lg" onClick={() => camRef.current?.click()}>
              {L(lang, "צלם שוב", "Retake")}
            </Button>
            <Button size="lg" onClick={() => setStage({ s: "portion" })} data-testid="photo-next">
              {L(lang, "המשך", "Continue")}
            </Button>
          </div>
        </div>
      )}

      {stage.s === "portion" && (
        <div className="animate-rise space-y-5" data-testid="photo-portion">
          <fieldset>
            <legend className="mb-2 font-semibold">{L(lang, "של מי המנה?", "Whose plate is it?")}</legend>
            <div className="grid grid-cols-2 gap-2">
              {([
                ["personal", L(lang, "מנה אישית", "My own plate")],
                ["shared", L(lang, "למרכז השולחן", "Shared, for the table")],
              ] as Array<[Serving, string]>).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={serving === v}
                  onClick={() => setServing(v)}
                  data-testid={`serving-${v}`}
                  className={`min-h-14 rounded-[14px] px-3 text-[15px] font-semibold transition active:scale-[.97] touch-manipulation ${serving === v ? "bg-coral-strong text-on-coral" : "border border-line bg-surface"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 font-semibold">
              {serving === "shared" ? L(lang, "כמה מהמגש אכלת?", "How much of the dish did you eat?") : L(lang, "כמה מהצלחת אכלת?", "How much of the plate did you eat?")}
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {PORTIONS.map((p) => (
                <button
                  key={p.he}
                  type="button"
                  aria-pressed={Math.abs(portion - p.value) < 0.01}
                  onClick={() => setPortion(p.value)}
                  data-testid={`portion-${p.en}`}
                  className={`min-h-14 rounded-[14px] px-3 text-[15px] font-semibold transition active:scale-[.97] touch-manipulation ${Math.abs(portion - p.value) < 0.01 ? "bg-coral-strong text-on-coral" : "border border-line bg-surface"}`}
                >
                  {L(lang, p.he, p.en)}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">{L(lang, "ההערכה תחושב רק לפי מה שאכלת. אפשר לתקן כל רכיב אחר כך.", "The estimate counts only what you ate. You can adjust every item next.")}</p>
          </fieldset>
          {targets.length > 0 && (
            <label className="flex min-h-14 items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-4" data-testid="share-toggle">
              <span className="text-[15px] font-medium">
                {L(lang, `לשלוח גם ל${shareTarget?.name ?? targets[0].name} לבדיקה`, `Also send to ${shareTarget?.name ?? targets[0].name}`)}
                {shareTarget?.always ? <span className="block text-xs text-muted">{L(lang, "תמיד (אפשר לשנות בהגדרות)", "Always (change in settings)")}</span> : null}
              </span>
              <input
                type="checkbox"
                className="h-6 w-6 accent-[rgb(var(--coral))]"
                checked={!!share}
                onChange={(e) => {
                  if (!e.target.checked) return setShare(null);
                  const always = targets.find((t) => t.always);
                  if (always) return setShare({ tokenId: always.id, consent: null });
                  setConsentFor(targets[0].id); // explicit consent first — nothing is sent without it
                }}
              />
            </label>
          )}
          <div className="grid grid-cols-[1fr_2fr] gap-3">
            <Button variant="secondary" size="lg" onClick={() => setStage({ s: "preview" })}>
              {L(lang, "חזרה", "Back")}
            </Button>
            <Button size="lg" onClick={analyze} data-testid="photo-analyze">
              {L(lang, "נתח את הארוחה", "Analyse meal")}
            </Button>
          </div>
        </div>
      )}

      {consentFor && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/50 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="consent-title" data-testid="consent-sheet">
          <div className="max-h-[90vh] w-full max-w-[520px] overflow-y-auto rounded-t-hero bg-surface p-5 shadow-lift sm:rounded-hero">
            {(() => {
              const t = targets.find((x) => x.id === consentFor) ?? targets[0];
              const c = photoConsent(t.name);
              return (
                <>
                  <h2 id="consent-title" className="text-lg font-bold">{c.title}</h2>
                  {targets.length > 1 && (
                    <div className="mt-3 flex flex-wrap gap-2" role="radiogroup">
                      {targets.map((x) => (
                        <button key={x.id} type="button" role="radio" aria-checked={x.id === t.id} onClick={() => setConsentFor(x.id)} className={`min-h-11 rounded-pill px-4 text-sm font-semibold ${x.id === t.id ? "bg-coral-strong text-on-coral" : "border border-line"}`}>
                          {x.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <ul className="mt-3 list-disc space-y-2 ps-5 text-sm" data-testid="consent-body">
                    {c.body.map((b) => <li key={b}>{b}</li>)}
                  </ul>
                  <div className="mt-5 grid gap-2">
                    <Button size="lg" onClick={() => { setShare({ tokenId: t.id, consent: "once" }); setConsentFor(null); }} data-testid="consent-once">{c.once}</Button>
                    <Button size="lg" variant="secondary" onClick={() => { setShare({ tokenId: t.id, consent: "always" }); setConsentFor(null); }} data-testid="consent-always">{c.always}</Button>
                    <Button size="lg" variant="ghost" onClick={() => { setShare(null); setConsentFor(null); }} data-testid="consent-no">{c.no}</Button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {stage.s === "analyzing" && (
        <div className="flex flex-col items-center py-16 text-center" role="status" aria-live="polite">
          <div className="animate-bounce">
            <Pilot size={84} mood="think" />
          </div>
          <p className="mt-5 text-lg font-bold">{L(lang, "מזהה רכיבים ומחשב ערכים…", "Identifying items and computing values…")}</p>
          <p className="mt-1 text-sm text-muted">{L(lang, "בדרך כלל לוקח כמה שניות", "Usually takes a few seconds")}</p>
        </div>
      )}

      {stage.s === "describe" && (
        <div className="animate-rise">
          <p className="mb-3 text-sm text-muted">{L(lang, "כתוב או אמור מה אכלת, למשל: ״2 ביצים, פיתה מלאה וכף טחינה״", 'Type or say what you ate, e.g. "2 eggs, a whole-wheat pita and a spoon of tahini"')}</p>
          <div className="relative">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className="w-full rounded-card border border-line bg-surface p-4 pe-14 text-[16px] outline-none" placeholder={L(lang, "מה אכלת?", "What did you eat?")} />
            <button onClick={listen} aria-label={L(lang, "הקלטה קולית", "Voice input")} className={`absolute bottom-3 end-3 grid h-11 w-11 place-items-center rounded-full ${listening ? "bg-coral text-white animate-pulse" : "bg-surface-2"}`}>
              <Mic size={20} />
            </button>
          </div>
          <Button size="lg" className="mt-4 w-full" disabled={text.trim().length < 2} onClick={describe}>
            {L(lang, "המשך", "Continue")}
          </Button>
          <button onClick={() => setStage({ s: "pick" })} className="mt-2 h-10 w-full text-sm text-muted">
            {L(lang, "חזרה לצילום", "Back to camera")}
          </button>
        </div>
      )}

      {stage.s === "failed" && (
        <div className="flex flex-col items-center py-10 text-center">
          <Pilot size={72} mood="think" />
          <h2 className="mt-4 text-lg font-bold">
            {stage.reason === "NOT_FOOD"
              ? L(lang, "לא ראיתי אוכל בתמונה", "I didn't see food in this photo")
              : stage.reason === "DAILY_LIMIT"
              ? L(lang, "הגעת למכסת הצילומים היומית", "Daily photo limit reached")
              : stage.reason === "NETWORK"
              ? L(lang, "אין חיבור כרגע", "Connection problem")
              : L(lang, "לא הצלחתי לנתח את התמונה", "I couldn't analyse this photo")}
          </h2>
          <p className="mt-1 max-w-[32ch] text-sm text-muted">
            {stage.reason === "NOT_FOOD"
              ? L(lang, "אפשר לצלם שוב מקרוב, או לתאר את הארוחה במילים.", "Try again closer, or describe the meal in words.")
              : stage.reason === "DAILY_LIMIT"
              ? L(lang, "אפשר להמשיך לרשום בתיאור או בחיפוש.", "You can keep logging by description or search.")
              : L(lang, "שום ערך לא נוחש. אפשר לנסות שוב, לתאר במילים או לחפש במאגר.", "Nothing was guessed. Try again, describe it, or search the database.")}
          </p>
          <div className="mt-6 grid w-full gap-2">
            {stage.reason !== "DAILY_LIMIT" && (
              <Button size="lg" onClick={() => (stage.reason === "NETWORK" && imgRef.current ? analyze() : camRef.current?.click())}>
                {stage.reason === "NETWORK" ? L(lang, "נסה שוב", "Try again") : L(lang, "צלם שוב", "Retake photo")}
              </Button>
            )}
            <Button variant="secondary" size="lg" onClick={() => setStage({ s: "describe" })}>
              {L(lang, "לתאר במילים", "Describe in words")}
            </Button>
            <ButtonLink href="/log" variant="ghost">
              {L(lang, "חיפוש במאגר", "Search the database")}
            </ButtonLink>
          </div>
        </div>
      )}

      {stage.s === "review" && (
        <MealReview
          lang={lang}
          analysis={stage.analysis}
          photoUrl={stage.via === "photo" ? processedUrl : null}
          initialSlot={initialSlot}
          busy={busy}
          onSubmit={submit}
          onCancel={() => setStage({ s: "pick" })}
          submitLabel={L(lang, "אישור והוספה ליומן", "Confirm & add to diary")}
        />
      )}

      {stage.s === "saved" && (
        <div className="flex flex-col items-center py-12 text-center animate-pop">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-sage text-white dark:text-paper">
            <Check size={34} strokeWidth={3} />
          </span>
          <h2 className="mt-4 text-xl font-extrabold">{L(lang, "נוסף ליומן", "Added to your diary")}</h2>
          <p className="mt-1 text-muted">
            <span className="ltr">{stage.mealCalories}</span> {L(lang, "קלוריות בארוחה", "kcal in this meal")}
          </p>
          <p className="mt-1 text-xs text-muted" data-testid="saved-as-estimate">{L(lang, "נשמר כהערכה, ומסומן ביומן כך שתמיד אפשר לזהות ולתקן.", "Saved as an estimate and marked in your diary, so you can always spot and fix it.")}</p>
          <div className="mt-5 flex gap-6">
            <div>
              <div className="num ltr text-[40px]">{stage.totals.calories}</div>
              <div className="text-xs text-muted">{L(lang, "קלוריות היום", "kcal today")}</div>
            </div>
            <div>
              <div className="num ltr text-[40px] text-protein">{stage.totals.protein}</div>
              <div className="text-xs text-muted">{L(lang, "גרם חלבון היום", "g protein today")}</div>
            </div>
          </div>
          <div className="mt-8 grid w-full gap-2">
            <ButtonLink href="/" size="lg">{L(lang, "לדף הבית", "Back to home")}</ButtonLink>
            <Button variant="secondary" size="lg" onClick={() => { setStage({ s: "pick" }); setText(""); }}>
              {L(lang, "צלם עוד ארוחה", "Snap another meal")}
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  onresult: (e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void;
  onend: () => void;
  onerror: () => void;
  start: () => void;
}
