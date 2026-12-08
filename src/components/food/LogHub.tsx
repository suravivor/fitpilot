"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Barcode, Camera, Copy, Heart, Mic, Search, Trash2, X, Zap } from "lucide-react";
import QuickAdd from "./QuickAdd";
import { similarEntries, type DayMeal } from "@/lib/food/duplicates";
import { L, newRequestId, type Lang } from "@/lib/i18n-inline";
import { Sheet } from "../ui/Sheet";
import { Button } from "../ui/Button";
import { Segmented } from "../ui/Segmented";
import { toast } from "../ui/Toast";
import { EmptyState } from "../ui/Misc";
import FoodSearch from "./FoodSearch";
import AmountPicker from "./AmountPicker";
import BarcodeScanner from "./BarcodeScanner";
import CreateFood from "./CreateFood";
import { SLOT_LABEL, slotNow, type ChosenUnit, type FoodLite, type Slot } from "./types";

type Tab = "search" | "quick" | "saved" | "barcode" | "voice";

interface SavedMeal {
  id: string;
  name: string;
  kind?: string;
  servings?: number | null;
  perServing?: { calories: number; protein: number } | null;
  calories: number;
  protein: number;
  items: Array<{ food_name: string }>;
}
interface RecentMeal {
  id: string;
  local_date: string;
  meal_slot: Slot | null;
  name: string | null;
  calories: number;
  protein: number;
  foods: string;
}

export default function LogHub({ lang, slot: slotParam, date, initialTab }: { lang: Lang; slot: Slot | null; date: string | null; initialTab: Tab }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [slot, setSlot] = useState<Slot>(slotParam ?? slotNow());
  const [food, setFood] = useState<FoodLite | null>(null);
  const [creating, setCreating] = useState<{ name: string; barcode?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  // Non-blocking duplicate warning (task 2.4): resolved by "add anyway" or "cancel".
  const [dup, setDup] = useState<{ names: string[]; resolve: (go: boolean) => void } | null>(null);

  async function confirmIfDuplicate(body: { mealSlot?: string | null; items: Array<{ foodId?: string | null; name: string }> }): Promise<boolean> {
    try {
      const r = await fetch(`/api/meals${date ? `?date=${date}` : ""}`, { cache: "no-store" });
      if (!r.ok) return true; // never block logging because the check failed
      const d = (await r.json()) as { meals?: DayMeal[] };
      const hits = similarEntries(body.items, d.meals ?? [], body.mealSlot ?? null);
      if (!hits.length) return true;
      return await new Promise<boolean>((resolve) => setDup({ names: [...new Set(hits.map((h) => h.name))], resolve }));
    } catch {
      return true;
    }
  }
  const back = date ? `/nutrition?date=${date}` : "/nutrition";

  async function post(url: string, body: unknown, okMsg: string) {
    if (url === "/api/meals" && !(await confirmIfDuplicate(body as { mealSlot?: string | null; items: Array<{ foodId?: string | null; name: string }> }))) return false;
    setBusy(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(String(res.status));
      toast(okMsg);
      setAdded((n) => n + 1);
      router.refresh();
      return true;
    } catch {
      toast(L(lang, "לא נשמר. בדוק חיבור ונסה שוב.", "Not saved. Check your connection and retry."), "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addFood(f: FoodLite, grams: number, unit?: ChosenUnit | null) {
    const ok = await post(
      "/api/meals",
      { clientRequestId: newRequestId(), date: date ?? undefined, mealSlot: slot, source: tab === "barcode" ? "BARCODE" : "MANUAL", items: [{ foodId: f.id, name: f.name, grams, unit: "g", ...(unit ? { unitLabel: unit.label, unitCount: unit.count } : {}) }] },
      L(lang, `${f.name} נוסף ל${SLOT_LABEL[slot].he}`, `${f.name} added to ${SLOT_LABEL[slot].en}`)
    );
    if (ok) setFood(null);
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-[520px] px-4 pb-16 pt-[max(env(safe-area-inset-top),16px)]">
      <header className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="text-[26px] font-extrabold">{L(lang, "הוספת מזון", "Add food")}</h1>
          {added > 0 && <p className="text-sm text-sage">{L(lang, `${added} פריטים נוספו`, `${added} added`)}</p>}
        </div>
        <Link href={back} aria-label={L(lang, "סיום", "Done")} className="grid h-10 w-10 place-items-center rounded-full bg-surface shadow-lift">
          <X size={20} />
        </Link>
      </header>

      <Link href={`/log/photo?slot=${slot}`} className="mb-4 flex items-center gap-3 rounded-card bg-coral-strong p-4 text-on-coral shadow-lift">
        <Camera size={26} />
        <div>
          <div className="font-bold">{L(lang, "צילום ארוחה", "Snap a meal")}</div>
          <div className="text-sm opacity-85">{L(lang, "הדרך המהירה: צלם ואשר", "Fastest: snap and confirm")}</div>
        </div>
      </Link>

      <div className="mb-4 flex gap-2 overflow-x-auto no-scrollbar">
        {(Object.keys(SLOT_LABEL) as Slot[]).map((s) => (
          <button key={s} onClick={() => setSlot(s)} aria-pressed={slot === s} className={`h-9 shrink-0 rounded-pill px-3.5 text-sm font-medium ${slot === s ? "bg-ink text-paper" : "border border-line bg-surface"}`}>
            {SLOT_LABEL[s][lang]}
          </button>
        ))}
      </div>

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "search", label: <span className="inline-flex items-center gap-1"><Search size={15} />{L(lang, "חיפוש", "Search")}</span> },
          { value: "quick", label: <span className="inline-flex items-center gap-1"><Zap size={15} />{L(lang, "מהיר", "Quick")}</span> },
          { value: "saved", label: <span className="inline-flex items-center gap-1"><Heart size={15} />{L(lang, "שמורות", "Saved")}</span> },
          { value: "barcode", label: <span className="inline-flex items-center gap-1"><Barcode size={15} />{L(lang, "ברקוד", "Barcode")}</span> },
          { value: "voice", label: <span className="inline-flex items-center gap-1"><Mic size={15} />{L(lang, "קול", "Voice")}</span> },
        ]}
      />

      <div className="mt-4">
        {tab === "search" && (
          <FoodSearch
            lang={lang}
            onPick={setFood}
            onCreate={(name) => setCreating({ name })}
            onPickRecent={(r) =>
              post(
                "/api/meals",
                {
                  clientRequestId: newRequestId(),
                  date: date ?? undefined,
                  mealSlot: slot,
                  items: [r.food_item_id ? { foodId: r.food_item_id, name: r.food_name, grams: r.quantity } : { foodId: null, name: r.food_name, grams: r.quantity, manual: { calories: r.calories_kcal, protein: r.protein_g, carbs: 0, fat: 0 } }],
                },
                L(lang, `${r.food_name} נוסף`, `${r.food_name} added`)
              )
            }
          />
        )}
        {tab === "quick" && (
          <QuickAdd
            lang={lang}
            busy={busy}
            onAdd={async (item, saveAsFood) => {
              const ok = await post(
                "/api/meals",
                { clientRequestId: newRequestId(), date: date ?? undefined, mealSlot: slot, source: "MANUAL", items: [item] },
                L(lang, `${item.name} נוסף ל${SLOT_LABEL[slot].he}`, `${item.name} added to ${SLOT_LABEL[slot].en}`)
              );
              if (ok && saveAsFood) {
                const k = 100 / item.grams;
                const r = await fetch("/api/foods", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    name: item.name,
                    caloriesPer100: Math.round(item.manual.calories * k),
                    proteinPer100: +(item.manual.protein * k).toFixed(1),
                    carbsPer100: +(item.manual.carbs * k).toFixed(1),
                    fatPer100: +(item.manual.fat * k).toFixed(1),
                    servingG: item.grams,
                  }),
                });
                toast(r.ok ? L(lang, "נשמר גם כמזון במאגר שלך", "Also saved as a food") : L(lang, "נרשם ביומן, אבל השמירה כמזון נכשלה (ערכים לא סבירים ל-100 גרם)", "Logged, but saving as a food failed"), r.ok ? "ok" : "error");
              }
              return ok;
            }}
          />
        )}
        {tab === "saved" && <SavedTab lang={lang} slot={slot} date={date} post={post} />}
        {tab === "barcode" && (
          <BarcodeScanner
            lang={lang}
            onFound={setFood}
            onMissing={(code) => setCreating({ name: "", barcode: code })}
          />
        )}
        {tab === "voice" && (
          <div className="rounded-card bg-surface p-5 text-center shadow-lift">
            <Mic size={32} className="mx-auto text-coral-strong" />
            <p className="mt-2 font-semibold">{L(lang, "אמור או כתוב מה אכלת", "Say or type what you ate")}</p>
            <p className="mt-1 text-sm text-muted">{L(lang, "אזהה את הפריטים ואחשב ערכים ממאגר המזון, ואתה מאשר.", "I'll identify the items, compute values from the database, and you confirm.")}</p>
            <Link href={`/log/photo?slot=${slot}#describe`} onClick={() => sessionStorage.setItem("fp-describe", "1")} className="mt-4 inline-flex h-12 items-center rounded-[14px] bg-coral-strong px-6 font-semibold text-on-coral">
              {L(lang, "להתחיל", "Start")}
            </Link>
          </div>
        )}
      </div>

      <Sheet open={food != null} onClose={() => setFood(null)} title={food?.name} closeLabel={L(lang, "סגירה", "Close")}>
        {food && <AmountPicker lang={lang} food={food} slot={slot} onSlot={setSlot} busy={busy} onConfirm={(g, u) => addFood(food, g, u)} confirmLabel={L(lang, "הוספה ליומן", "Add to diary")} />}
      </Sheet>

      <Sheet open={dup != null} onClose={() => { dup?.resolve(false); setDup(null); }} title={L(lang, "כבר נרשם היום", "Already logged today")} closeLabel={L(lang, "ביטול", "Cancel")}>
        {dup && (
          <div className="space-y-3" data-testid="duplicate-warning">
            <p className="text-sm">{L(lang, `כבר נרשם היום ${dup.names.join(", ")}. להוסיף בכל זאת?`, `${dup.names.join(", ")} is already logged today. Add anyway?`)}</p>
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={() => { dup.resolve(true); setDup(null); }}>{L(lang, "הוספה בכל זאת", "Add anyway")}</Button>
              <Button variant="secondary" onClick={() => { dup.resolve(false); setDup(null); }}>{L(lang, "ביטול", "Cancel")}</Button>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet open={creating != null} onClose={() => setCreating(null)} title={L(lang, "מזון חדש", "New food")} closeLabel={L(lang, "סגירה", "Close")}>
        {creating && (
          <CreateFood
            lang={lang}
            initialName={creating.name}
            barcode={creating.barcode}
            onCreated={(f) => {
              setCreating(null);
              setFood(f);
            }}
          />
        )}
      </Sheet>
    </main>
  );
}

function SavedTab({ lang, slot, date, post }: { lang: Lang; slot: Slot; date: string | null; post: (url: string, body: unknown, ok: string) => Promise<boolean> }) {
  const [saved, setSaved] = useState<SavedMeal[] | null>(null);
  const [recent, setRecent] = useState<RecentMeal[]>([]);
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    Promise.all([fetch("/api/saved-meals").then((r) => r.json()), fetch("/api/meals/recent").then((r) => r.json())])
      .then(([a, b]) => {
        setSaved((a as { savedMeals: SavedMeal[] }).savedMeals ?? []);
        setRecent((b as { meals: RecentMeal[] }).meals ?? []);
      })
      .catch(() => setSaved([]));
  }, []);
  if (!saved) return <div className="h-40 animate-pulse rounded-card bg-surface-2" />;
  return (
    <div>
      <h2 className="mb-2 text-sm font-semibold text-muted">{L(lang, "ארוחות שמורות", "Saved meals")}</h2>
      {saved.length === 0 ? (
        <EmptyState title={L(lang, "עוד אין ארוחות שמורות", "No saved meals yet")} body={L(lang, "ביומן אפשר לשמור כל ארוחה כמועדפת ולהוסיף אותה כאן בלחיצה.", "In your diary, save any meal as a favourite to add it here in one tap.")} />
      ) : (
        <ul className="space-y-2">
          {saved.map((m) => (
            <li key={m.id} className="flex items-center gap-3 rounded-card bg-surface p-3.5 shadow-lift">
              {m.kind === "recipe" && m.perServing ? (
                <div className="min-w-0 flex-1" data-testid="recipe-row">
                  <div className="truncate font-semibold">
                    {m.name} <span className="text-xs font-normal text-muted">· {L(lang, "מתכון", "recipe")}</span>
                  </div>
                  <div className="truncate text-xs text-muted">
                    {L(lang, "למנה", "per serving")}: <span className="ltr">{m.perServing.calories} kcal · {m.perServing.protein}g</span> · {L(lang, `${m.servings} מנות במתכון`, `${m.servings} servings`)}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[0.5, 1, 1.5, 2].map((k) => (
                      <button
                        key={k}
                        className="h-8 rounded-pill border border-line px-3 text-xs font-medium"
                        onClick={() => post(`/api/saved-meals/${m.id}`, { clientRequestId: newRequestId(), date: date ?? undefined, mealSlot: slot, portion: k }, L(lang, `${m.name} נוסף`, `${m.name} added`))}
                      >
                        {k === 0.5 ? L(lang, "חצי מנה", "½ serving") : k === 1 ? L(lang, "מנה", "1 serving") : L(lang, `${k} מנות`, `${k} servings`)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <button
                  className="min-w-0 flex-1 text-start"
                  onClick={() => post(`/api/saved-meals/${m.id}`, { clientRequestId: newRequestId(), date: date ?? undefined, mealSlot: slot }, L(lang, `${m.name} נוסף`, `${m.name} added`))}
                >
                  <div className="truncate font-semibold">{m.name}</div>
                  <div className="truncate text-xs text-muted">
                    <span className="ltr">{m.calories} kcal · {m.protein}g</span> · {m.items.map((i) => i.food_name).join(", ")}
                  </div>
                </button>
              )}
              <button
                aria-label={L(lang, "מחיקה", "Delete")}
                onClick={async () => {
                  await fetch(`/api/saved-meals/${m.id}`, { method: "DELETE" });
                  setSaved((s) => (s ?? []).filter((x) => x.id !== m.id));
                }}
                className="grid h-9 w-9 place-items-center rounded-full text-muted"
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {recent.length > 0 && (
        <>
          <h2 className="mb-2 mt-6 text-sm font-semibold text-muted">{L(lang, "העתקת ארוחה קודמת", "Copy a previous meal")}</h2>
          <ul className="space-y-2">
            {recent.map((m) => (
              <li key={m.id}>
                <button
                  onClick={() => post("/api/meals/copy", { clientRequestId: newRequestId(), mealId: m.id, toDate: date ?? undefined }, L(lang, "הארוחה הועתקה", "Meal copied"))}
                  className="flex w-full items-center gap-3 rounded-card bg-surface p-3.5 text-start shadow-lift"
                >
                  <Copy size={18} className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{m.name ?? m.foods}</span>
                    <span className="text-xs text-muted">
                      {m.meal_slot ? SLOT_LABEL[m.meal_slot][lang] : ""} · <span className="ltr">{m.local_date.slice(5).split("-").reverse().join("/")} · {m.calories} kcal</span>
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <Button variant="secondary" className="mt-6 w-full" onClick={() => post("/api/meals/copy", { clientRequestId: newRequestId(), fromDate: yesterdayOf(date), toDate: date ?? undefined }, L(lang, "היום הקודם הועתק", "Previous day copied"))}>
        <Copy size={16} /> {L(lang, "העתק את כל היום הקודם", "Copy the whole previous day")}
      </Button>
    </div>
  );
}

function yesterdayOf(date: string | null): string {
  const base = date ? new Date(`${date}T12:00:00Z`) : new Date();
  base.setUTCDate(base.getUTCDate() - 1);
  if (!date) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  return base.toISOString().slice(0, 10);
}
