"use client";
// Confirmation screen for photo and voice/text logging. Every number shown
// is computed from the matched database food × grams (same function the
// server uses on save). Unmatched items carry no numbers until the user
// picks a food or types values — nothing is invented.
import { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, PencilLine, Plus, RefreshCw, Trash2 } from "lucide-react";
import { macrosFor, type Macros } from "@/lib/food/calc";
import { L, type Lang } from "@/lib/i18n-inline";
import { Stepper } from "../ui/Stepper";
import { Sheet } from "../ui/Sheet";
import { Button } from "../ui/Button";
import { Chip } from "../ui/Segmented";
import { ConfidenceBadge } from "../ui/Misc";
import FoodSearch from "./FoodSearch";
import { SLOT_LABEL, type FoodLite, type Slot } from "./types";

export interface AnalyzedItem {
  key: string;
  detectedName: string;
  preparation: string | null;
  gramsLow: number;
  gramsHigh: number;
  grams: number;
  aiConfidence: number;
  match: {
    foodId: string;
    name: string;
    source: string | null;
    per100: { calories_per_100: number; protein_per_100: number; carbs_per_100: number; fat_per_100: number };
    servingG: number | null;
    servingLabel: string | null;
    score: number;
    fromCorrection: boolean;
  } | null;
  suggestions: Array<{ foodId: string; name: string; score: number }>;
  confidence: "HIGH" | "MEDIUM" | "LOW";
}

export interface Analysis {
  items: AnalyzedItem[];
  clarification: { itemKey: string; question: string } | null;
}

interface Row {
  key: string;
  detectedName: string | null;
  foodId: string | null;
  name: string;
  per100: FoodLite | null;
  manual: Macros | null;
  grams: number;
  gramsLow: number | null;
  gramsHigh: number | null;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  suggestions: Array<{ foodId: string; name: string }>;
  fromCorrection: boolean;
}

export interface ReviewSubmitItem {
  foodId: string | null;
  name: string;
  grams: number;
  detectedName: string | null;
  gramsLow: number | null;
  gramsHigh: number | null;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  estimated: boolean;
  manual: Macros | null;
}

function toRows(a: Analysis): Row[] {
  return a.items.map((i) => ({
    key: i.key,
    detectedName: i.detectedName,
    foodId: i.match?.foodId ?? null,
    name: i.match?.name ?? i.detectedName,
    per100: i.match ? { id: i.match.foodId, name: i.match.name, ...i.match.per100, serving_g: i.match.servingG, serving_label: i.match.servingLabel, source: i.match.source } : null,
    manual: null,
    grams: i.grams,
    gramsLow: i.gramsLow,
    gramsHigh: i.gramsHigh,
    confidence: i.confidence,
    suggestions: i.suggestions,
    fromCorrection: i.match?.fromCorrection ?? false,
  }));
}

function rowMacros(r: Row): Macros | null {
  if (r.per100) return macrosFor(r.per100, r.grams);
  return r.manual;
}

export default function MealReview({
  lang,
  analysis,
  photoUrl,
  initialSlot,
  busy,
  onSubmit,
  onCancel,
  submitLabel,
}: {
  lang: Lang;
  analysis: Analysis;
  photoUrl?: string | null;
  initialSlot: Slot;
  busy: boolean;
  onSubmit: (items: ReviewSubmitItem[], slot: Slot) => void;
  onCancel: () => void;
  submitLabel: string;
}) {
  const [rows, setRows] = useState<Row[]>(() => toRows(analysis));
  const [slot, setSlot] = useState<Slot>(initialSlot);
  const [clarify, setClarify] = useState(analysis.clarification);
  const [picking, setPicking] = useState<{ mode: "replace"; key: string } | { mode: "add" } | null>(null);
  const [manualFor, setManualFor] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const totals = useMemo(() => {
    const t = { calories: 0, protein: 0, carbs: 0, fat: 0 };
    for (const r of rows) {
      const m = rowMacros(r);
      if (!m) continue;
      t.calories += m.calories;
      t.protein += m.protein;
      t.carbs += m.carbs;
      t.fat += m.fat;
    }
    return t;
  }, [rows]);
  const unresolved = rows.filter((r) => !r.per100 && !r.manual).length;

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const labels = { HIGH: L(lang, "ביטחון גבוה", "High confidence"), MEDIUM: L(lang, "ביטחון בינוני", "Medium"), LOW: L(lang, "כדאי לבדוק", "Please check") };

  function pickFood(f: FoodLite) {
    if (!picking) return;
    if (picking.mode === "replace") {
      update(picking.key, { foodId: f.id, name: f.name, per100: f, manual: null, confidence: "MEDIUM" });
    } else {
      setRows((rs) => [
        ...rs,
        { key: `n${Date.now()}`, detectedName: null, foodId: f.id, name: f.name, per100: f, manual: null, grams: f.serving_g ?? 100, gramsLow: null, gramsHigh: null, confidence: "HIGH", suggestions: [], fromCorrection: false },
      ]);
    }
    setPicking(null);
  }

  const clarifyRow = clarify ? rows.find((r) => r.key === clarify.itemKey) : null;

  return (
    <div className="animate-rise">
      {photoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoUrl} alt={L(lang, "תמונת הארוחה", "Meal photo")} className="mb-4 aspect-[4/3] w-full rounded-hero object-cover" />
      )}

      <div className="rounded-card bg-surface p-4 shadow-lift">
        <div className="flex items-end justify-between">
          <div>
            <div className="text-sm text-muted">{L(lang, "סה״כ בארוחה", "Meal total")}</div>
            <div className="num ltr text-[52px] text-coral-strong">{Math.round(totals.calories)}</div>
            <div className="-mt-1 text-xs text-muted">{L(lang, "קלוריות", "kcal")}</div>
          </div>
          <div className="flex gap-4 text-center">
            <div><div className="num ltr text-[26px] text-protein">{Math.round(totals.protein)}</div><div className="text-[11px] text-muted">{L(lang, "חלבון", "protein")}</div></div>
            <div><div className="num ltr text-[26px] text-carbs">{Math.round(totals.carbs)}</div><div className="text-[11px] text-muted">{L(lang, "פחמימות", "carbs")}</div></div>
            <div><div className="num ltr text-[26px] text-fat">{Math.round(totals.fat)}</div><div className="text-[11px] text-muted">{L(lang, "שומן", "fat")}</div></div>
          </div>
        </div>
        <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-muted">
          {L(lang, "הכמויות הן הערכה מהתמונה, לא שקילה. הערכים מחושבים ממאגר המזון לפי הכמות — אפשר לתקן כל פריט.", "Amounts are estimated from the photo, not weighed. Values are computed from the food database for each amount — adjust anything.")}
        </p>
      </div>

      {clarify && clarifyRow && (
        <div className="mt-4 rounded-card border border-carbs/40 bg-carbs-soft p-4">
          <p className="font-medium">{clarify.question}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Chip onClick={() => setClarify(null)}>{L(lang, "כן, בערך", "Yes, about right")}</Chip>
            {clarifyRow.gramsLow != null && (
              <Chip onClick={() => { update(clarifyRow.key, { grams: Math.max(5, Math.round(clarifyRow.gramsLow! * 0.75)) }); setClarify(null); }}>{L(lang, "פחות מזה", "Less")}</Chip>
            )}
            {clarifyRow.gramsHigh != null && (
              <Chip onClick={() => { update(clarifyRow.key, { grams: Math.round(clarifyRow.gramsHigh! * 1.25) }); setClarify(null); }}>{L(lang, "יותר מזה", "More")}</Chip>
            )}
          </div>
        </div>
      )}

      <ul className="mt-4 space-y-3">
        {rows.map((r) => {
          const m = rowMacros(r);
          const open = expanded === r.key;
          return (
            <li key={r.key} className={`rounded-card bg-surface p-4 shadow-lift ${!m ? "ring-2 ring-coral/60" : ""}`}>
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold leading-snug">{r.name}</div>
                  {r.detectedName && r.detectedName !== r.name && (
                    <div className="text-xs text-muted">{L(lang, `זוהה בתמונה: ${r.detectedName}`, `Detected: ${r.detectedName}`)}</div>
                  )}
                  {r.fromCorrection && <div className="text-xs text-sage">{L(lang, "לפי התיקונים הקודמים שלך", "Based on your past corrections")}</div>}
                </div>
                {m ? <ConfidenceBadge level={r.confidence} labels={labels} /> : null}
              </div>

              {m ? (
                <>
                  <div className="mt-3">
                    <Stepper value={r.grams} onChange={(g) => update(r.key, { grams: g })} step={r.grams >= 100 ? 10 : 5} min={1} max={3000} unit={L(lang, "גרם", "g")} label={L(lang, "כמות", "Amount")} />
                    {r.gramsLow != null && r.gramsHigh != null && r.gramsHigh > r.gramsLow && (
                      <p className="mt-1.5 text-xs text-muted">
                        {L(lang, "טווח משוער מהתמונה:", "Estimated range:")} <span className="ltr">{r.gramsLow}–{r.gramsHigh} g</span>
                      </p>
                    )}
                  </div>
                  <div className="mt-3 flex items-center justify-between text-sm">
                    <span className="ltr font-semibold">{Math.round(m.calories)} kcal</span>
                    <span className="ltr text-protein">{Math.round(m.protein)}g P</span>
                    <span className="ltr text-carbs">{Math.round(m.carbs)}g C</span>
                    <span className="ltr text-fat">{Math.round(m.fat)}g F</span>
                  </div>
                </>
              ) : (
                <div className="mt-3 flex items-start gap-2 rounded-[12px] bg-coral-soft p-3 text-sm">
                  <AlertTriangle size={18} className="mt-0.5 shrink-0 text-coral-strong" />
                  <span>{L(lang, "לא מצאתי את זה במאגר, ולכן לא חישבתי ערכים. בחר מאכל מתאים או הזן ערכים בעצמך.", "I couldn't find this in the database, so no values were computed. Pick a matching food or enter values.")}</span>
                </div>
              )}

              <div className="mt-3 flex flex-wrap gap-2">
                <button onClick={() => setPicking({ mode: "replace", key: r.key })} className="inline-flex h-9 items-center gap-1.5 rounded-pill bg-surface-2 px-3 text-sm font-medium">
                  <RefreshCw size={15} /> {m ? L(lang, "החלף מאכל", "Change food") : L(lang, "בחר מהמאגר", "Pick from database")}
                </button>
                {!r.per100 && (
                  <button onClick={() => setManualFor(r.key)} className="inline-flex h-9 items-center gap-1.5 rounded-pill bg-surface-2 px-3 text-sm font-medium">
                    <PencilLine size={15} /> {L(lang, "הזנה ידנית", "Enter values")}
                  </button>
                )}
                <button onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="inline-flex h-9 items-center gap-1.5 rounded-pill px-3 text-sm font-medium text-bad">
                  <Trash2 size={15} /> {L(lang, "הסר", "Remove")}
                </button>
                {r.suggestions.length > 0 && (
                  <button onClick={() => setExpanded(open ? null : r.key)} className="inline-flex h-9 items-center gap-1 px-2 text-sm text-muted">
                    {L(lang, "אולי התכוונת", "Did you mean")} <ChevronDown size={15} className={open ? "rotate-180" : ""} />
                  </button>
                )}
              </div>
              {open && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.suggestions.map((sg) => (
                    <Chip
                      key={sg.foodId}
                      onClick={async () => {
                        const res = await fetch(`/api/foods?q=${encodeURIComponent(sg.name)}`);
                        const data = (await res.json().catch(() => ({ results: [] }))) as { results: FoodLite[] };
                        const f = data.results.find((x) => x.id === sg.foodId);
                        if (f) update(r.key, { foodId: f.id, name: f.name, per100: f, manual: null });
                        setExpanded(null);
                      }}
                    >
                      {sg.name}
                    </Chip>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <button onClick={() => setPicking({ mode: "add" })} className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-card border border-dashed border-line text-sm font-medium text-muted">
        <Plus size={18} /> {L(lang, "הוספת פריט שלא זוהה", "Add a missing item")}
      </button>

      <div className="mt-5 flex gap-2 overflow-x-auto no-scrollbar">
        {(Object.keys(SLOT_LABEL) as Slot[]).map((s) => (
          <Chip key={s} active={slot === s} onClick={() => setSlot(s)}>
            {SLOT_LABEL[s][lang]}
          </Chip>
        ))}
      </div>

      <div className="sticky bottom-0 -mx-4 mt-5 bg-paper/95 px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-3 backdrop-blur">
        <Button
          size="lg"
          className="w-full"
          disabled={busy || rows.length === 0 || unresolved > 0}
          onClick={() =>
            onSubmit(
              rows.map((r) => ({
                foodId: r.per100 ? r.foodId : null,
                name: r.name,
                grams: r.grams,
                detectedName: r.detectedName,
                gramsLow: r.gramsLow,
                gramsHigh: r.gramsHigh,
                confidence: r.confidence,
                estimated: r.detectedName != null,
                manual: r.per100 ? null : r.manual,
              })),
              slot
            )
          }
        >
          {unresolved > 0 ? L(lang, `נשארו ${unresolved} פריטים לבחירה`, `${unresolved} item(s) need a match`) : busy ? L(lang, "שומר…", "Saving…") : submitLabel}
        </Button>
        <button onClick={onCancel} className="mt-2 h-10 w-full text-sm font-medium text-muted">
          {L(lang, "ביטול", "Cancel")}
        </button>
      </div>

      <Sheet open={picking != null} onClose={() => setPicking(null)} title={picking?.mode === "add" ? L(lang, "הוספת פריט", "Add item") : L(lang, "בחירת מאכל", "Choose food")} closeLabel={L(lang, "סגירה", "Close")}>
        <FoodSearch
          lang={lang}
          onPick={pickFood}
          initialQuery={picking?.mode === "replace" ? rows.find((r) => r.key === picking.key)?.detectedName ?? "" : ""}
          priority={picking?.mode === "replace" ? rows.find((r) => r.key === picking.key)?.suggestions : undefined}
        />
      </Sheet>

      <ManualSheet
        key={manualFor ?? "none"}
        lang={lang}
        open={manualFor != null}
        onClose={() => setManualFor(null)}
        name={rows.find((r) => r.key === manualFor)?.name ?? ""}
        grams={rows.find((r) => r.key === manualFor)?.grams ?? 100}
        onSave={(name, grams, m) => {
          if (manualFor) update(manualFor, { name, grams, manual: m, confidence: "MEDIUM" });
          setManualFor(null);
        }}
      />
    </div>
  );
}

function ManualSheet({ lang, open, onClose, name, grams, onSave }: { lang: Lang; open: boolean; onClose: () => void; name: string; grams: number; onSave: (name: string, grams: number, m: Macros) => void }) {
  const [n, setN] = useState(name);
  const [g, setG] = useState(grams);
  const [v, setV] = useState({ calories: "", protein: "", carbs: "", fat: "" });
  const valid = n.trim() && v.calories !== "" && Number(v.calories) >= 0;
  return (
    <Sheet open={open} onClose={onClose} title={L(lang, "הזנת ערכים ידנית", "Enter values")}>
      <p className="mb-3 text-sm text-muted">{L(lang, "הערכים יישמרו כפי שהזנת, מסומנים כהערכה.", "Values are saved as entered and marked as an estimate.")}</p>
      <input value={n} onChange={(e) => setN(e.target.value)} placeholder={L(lang, "שם המאכל", "Food name")} className="mb-3 h-12 w-full rounded-[14px] border border-line bg-surface px-3" />
      <Stepper value={g} onChange={setG} step={10} min={1} unit={L(lang, "גרם", "g")} />
      <div className="mt-3 grid grid-cols-2 gap-2">
        {([
          ["calories", L(lang, "קלוריות", "Calories")],
          ["protein", L(lang, "חלבון (ג׳)", "Protein (g)")],
          ["carbs", L(lang, "פחמימות (ג׳)", "Carbs (g)")],
          ["fat", L(lang, "שומן (ג׳)", "Fat (g)")],
        ] as const).map(([k, label]) => (
          <label key={k} className="block">
            <span className="mb-1 block text-xs text-muted">{label}</span>
            <input type="number" inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className="h-12 w-full rounded-[14px] border border-line bg-surface px-3" />
          </label>
        ))}
      </div>
      <Button size="lg" className="mt-4 w-full" disabled={!valid} onClick={() => onSave(n.trim(), g, { calories: Number(v.calories) || 0, protein: Number(v.protein) || 0, carbs: Number(v.carbs) || 0, fat: Number(v.fat) || 0 })}>
        {L(lang, "שמירה", "Save")}
      </Button>
    </Sheet>
  );
}
