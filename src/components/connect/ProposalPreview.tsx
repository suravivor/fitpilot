// Shows exactly what an approval will save. Values are FitPilot's own calculation;
// estimates are labelled as estimates.
type Item = { name: string; grams: number; origin: string; quantitySource?: string; calories: number; protein: number; carbs: number; fat: number };
export type PreviewProposal = {
  proposalId: string;
  kind: "meal" | "water" | "weight" | "workout" | "edit_entry" | "context";
  status: string;
  preview: Record<string, unknown>;
  possibleDuplicates: Array<Record<string, unknown>>;
  createdAt: string;
  expiresAt: string;
  assistant?: string | null;
  saveMode?: string | null;
  canUndo?: boolean;
  entityId?: string | null;
};

const KIND: Record<string, string> = { meal: "ארוחה", water: "מים", weight: "משקל", workout: "אימון", edit_entry: "תיקון רישום", context: "מידע למאמן" };
const FIELD: Record<string, string> = { name: "שם", grams: "כמות (גרם)", unitLabel: "יחידה", unitCount: "מספר יחידות", calories: "קלוריות", protein: "חלבון", carbs: "פחמימות", fat: "שומן", alcohol: "אלכוהול", mealSlot: "ארוחה" };
const CONTEXT: Record<string, string> = { constraint: "אילוץ", event: "אירוע צפוי", preference: "העדפה", report: "דיווח" };
const fmtVal = (k: string, v: unknown) => (v == null || v === "" ? "—" : k === "mealSlot" ? (SLOT[String(v)] ?? String(v)) : String(v));
const SLOT: Record<string, string> = { breakfast: "בוקר", lunch: "צהריים", dinner: "ערב", snack: "נשנוש" };
const ORIGIN: Record<string, string> = { database: "ממאגר FitPilot", reported: "לפי דיווח", photo_estimate: "הערכה מתמונה", text_estimate: "הערכה מתיאור" };
export const STATUS: Record<string, string> = {
  pending: "ממתין לאישור",
  approving: "בתהליך",
  approved: "אושר ונשמר",
  auto_saved: "נשמר",
  undone: "בוטל",
  rejected: "נדחה",
  expired: "פג תוקף",
  failed: "נכשל",
};
/** How a saved proposal got in — always in Hebrew, never the internal code. */
export const SAVE_MODE: Record<string, string> = {
  user_approved: "אישרת באפליקציה",
  chat_confirmed: "אישרת בצ'אט",
  self_reported: "דיווח שלך",
  auto_policy: "נשמר אוטומטית לפי ההגדרה (לא אישרת ידנית)",
};
/** The status line under a decided proposal, e.g. "נשמר · אישרת בצ'אט". */
export function statusLine(status: string, saveMode?: string | null): string {
  const base = STATUS[status] ?? "עודכן";
  return (status === "approved" || status === "auto_saved") && saveMode && SAVE_MODE[saveMode] ? `${STATUS.auto_saved} · ${SAVE_MODE[saveMode]}` : base;
}
const DOMAIN: Record<string, string> = { fitness: "כושר", nutrition: "תזונה", sleep: "שינה", water: "מים", work: "עבודה", health: "בריאות", travel: "נסיעה", family: "משפחה" };

export function kindLabel(k: string) {
  return KIND[k] ?? k;
}

export function ProposalPreview({ p }: { p: PreviewProposal }) {
  const v = p.preview as Record<string, any>;
  return (
    <div className="space-y-2 text-sm">
      {p.kind === "edit_entry" && (
        <div data-testid="edit-entry-preview">
          <div className="font-semibold">
            תיקון של &quot;{v.before?.name}&quot; · {v.date}
          </div>
          <table className="mt-1 w-full overflow-hidden rounded-[14px] bg-paper text-xs">
            <thead>
              <tr className="text-muted">
                <th className="px-3 py-1.5 text-start font-medium">שדה</th>
                <th className="px-3 py-1.5 text-start font-medium">עכשיו</th>
                <th className="px-3 py-1.5 text-start font-medium">אחרי התיקון</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(v.changed as string[]).map((k) => (
                <tr key={k}>
                  <td className="px-3 py-1.5">{FIELD[k] ?? k}</td>
                  <td className="px-3 py-1.5 text-muted line-through">{fmtVal(k, v.before?.[k])}</td>
                  <td className="px-3 py-1.5 font-semibold">{fmtVal(k, v.after?.[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {v.reason && <p className="mt-1 text-xs text-muted">סיבה: {v.reason}</p>}
          <p className="mt-1 text-xs text-muted">אם הרישום ישתנה לפני האישור, התיקון לא יישמר, כדי לא לדרוס שינוי חדש יותר.</p>
        </div>
      )}
      {p.kind === "context" && (
        <div className="rounded-[14px] bg-paper p-3" data-testid="context-preview">
          <div className="text-xs text-muted">
            {CONTEXT[v.type] ?? "מידע"}
            {v.date ? ` · ${v.date}` : ""}
            {Array.isArray(v.domains) && v.domains.length ? ` · ${(v.domains as string[]).map((d) => DOMAIN[d] ?? d).join(", ")}` : ""}
            {v.endsAt ? ` · בתוקף עד ${String(v.endsAt).slice(0, 10)}` : ""}
          </div>
          <div className="mt-0.5 font-medium">{v.text}</div>
          <p className="mt-1 text-xs text-muted">באישור, המאמן יזכור את זה ויתחשב בזה בהמלצות. אפשר למחוק את זה מ&quot;מה המאמן זוכר&quot; בהגדרות.</p>
        </div>
      )}
      {p.kind === "meal" && (
        <>
          {v.photoShare && (
            <div className="rounded-[12px] bg-carbs-soft px-3 py-1.5 text-xs" data-testid="photo-share-note">
              מתמונה ששלחת · {v.photoShare.serving === "shared" ? "מנה למרכז השולחן" : "מנה אישית"} · נספר רק {Number(v.photoShare.portion) >= 0.99 ? "מה שאכלת (הכול)" : Number(v.photoShare.portion) >= 0.49 ? "חצי" : "שליש"}
            </div>
          )}
          <div className="font-semibold" data-testid="meal-preview-head">
            {v.mealSlot ? SLOT[v.mealSlot] ?? v.mealSlot : "ארוחה"}
            {v.mealSlot && v.mealSlotInferred ? <span className="text-xs font-normal text-muted"> (לפי שעת הדיווח)</span> : null} · {v.date}
            {v.name ? ` · ${v.name}` : ""}
          </div>
          <ul className="divide-y divide-line rounded-[14px] bg-paper">
            {(v.items as Item[]).map((it, i) => (
              <li key={i} className="flex items-start justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="block font-medium">{it.name}</span>
                  <span className="block text-xs text-muted">
                    {it.grams} גרם{it.quantitySource === "estimated" ? " (כמות משוערת)" : ""} · {ORIGIN[it.origin] ?? it.origin}
                  </span>
                </span>
                <span className="shrink-0 text-end tabular-nums">
                  {it.calories} קק"ל
                  <span className="block text-xs text-muted">חלבון {it.protein} ג׳</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex justify-between font-semibold tabular-nums">
            <span>סה"כ</span>
            <span>
              {v.totals.calories} קק"ל · חלבון {v.totals.protein} ג׳ · פחמימות {v.totals.carbs} ג׳ · שומן {v.totals.fat} ג׳
            </span>
          </div>
          {(v.items as Item[]).some((it) => it.origin.endsWith("_estimate") || it.quantitySource === "estimated") && (
            <p className="text-xs text-muted">חלק מהערכים הם הערכה. אחרי אישור הם יישמרו כהערכה, ויסומנו ב-≈ ביומן התזונה.</p>
          )}
        </>
      )}
      {p.kind === "water" && (
        <div>
          <span className="font-semibold">{v.ml} מ"ל מים</span> · {v.date}
          <span className="block text-xs text-muted">רשום עד עכשיו באותו יום: {v.currentMl} מ"ל</span>
        </div>
      )}
      {p.kind === "weight" && (
        <div>
          {v.kg != null && <span className="font-semibold">{v.kg} ק"ג</span>}
          {v.kg != null && v.waistCm != null && " · "}
          {v.waistCm != null && <span className="font-semibold">היקף מותניים {v.waistCm} ס"מ</span>} · {v.date}
          {v.kg != null && v.previousKg != null && <span className="block text-xs text-muted">שקילה קודמת: {v.previousKg} ק"ג</span>}
          {v.waistCm != null && v.previousWaistCm != null && <span className="block text-xs text-muted">היקף קודם: {v.previousWaistCm} ס"מ</span>}
          {v.unusualChange && <span className="block text-xs font-semibold text-coral-strong">שינוי חריג של יותר מ-3 ק"ג. כדאי לוודא שהמספר נכון.</span>}
        </div>
      )}
      {p.kind === "workout" && (
        <div className="space-y-1">
          <div className="font-semibold">
            {v.name ?? "אימון"} · {v.date}
            {v.durationMinutes ? ` · ${v.durationMinutes} דק׳` : ""}
          </div>
          <ul className="space-y-1">
            {(v.exercises as Array<{ name: string; sets: Array<{ reps: number | null; weightKg: number | null }> }>).map((e, i) => (
              <li key={i} className="rounded-[12px] bg-paper px-3 py-2">
                <span className="font-medium">{e.name}</span>
                <span className="block text-xs text-muted tabular-nums ltr text-start">{e.sets.map((s) => `${s.weightKg ?? "—"}kg×${s.reps ?? "—"}`).join("  ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.possibleDuplicates.length > 0 && (
        <p className="rounded-[12px] bg-coral-soft px-3 py-2 text-xs font-medium text-coral-strong">
          {p.kind === "meal" && p.possibleDuplicates.some((d) => typeof d.name === "string")
            ? `ייתכן שזה כבר רשום באותה ארוחה: ${p.possibleDuplicates
                .map((d) => `${String(d.name)}${typeof d.calories === "number" ? ` (${d.calories} קק"ל)` : ""}${d.type === "pending_proposal" ? " — הצעה שעוד ממתינה" : ""}`)
                .slice(0, 3)
                .join(", ")}. אפשר להחליף, למזג או להוסיף בכל זאת.`
            : `ייתכן שזה כבר רשום: באותו יום יש ${p.possibleDuplicates.length} ${p.kind === "meal" ? "ארוחות" : p.kind === "weight" ? "שקילות" : "רישומים"} דומים. בדוק לפני שאתה מאשר.`}
        </p>
      )}
    </div>
  );
}
