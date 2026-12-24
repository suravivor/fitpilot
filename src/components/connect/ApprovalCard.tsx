"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Undo2 } from "lucide-react";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import { ProposalPreview, STATUS, kindLabel, statusLine, type PreviewProposal } from "./ProposalPreview";

const SLOTS: Array<{ key: "breakfast" | "lunch" | "dinner" | "snack"; label: string }> = [
  { key: "breakfast", label: "בוקר" },
  { key: "lunch", label: "צהריים" },
  { key: "dinner", label: "ערב" },
  { key: "snack", label: "נשנוש" },
];

type Dup = { type?: string; name?: string; calories?: number | null; mealId?: string | null; time?: string | null };
type Body = { decision: "approve" | "reject" | "undo"; mealSlot?: string; resolution?: "add" | "replace" | "merge"; targetMealId?: string };

/** Unique logged meals among the duplicate hits (only those can be replaced or merged into). */
export function targetMeals(dups: Dup[]): Array<{ mealId: string; label: string }> {
  const seen = new Map<string, string[]>();
  for (const d of dups) {
    if (!d.mealId || d.type === "pending_proposal") continue;
    const l = seen.get(d.mealId) ?? [];
    l.push(`${d.name ?? ""}${typeof d.calories === "number" ? ` (${d.calories} קק"ל)` : ""}`);
    seen.set(d.mealId, l);
  }
  return [...seen.entries()].map(([mealId, parts]) => ({ mealId, label: parts.join(", ") }));
}

/** Where the user edits what was saved. */
export function editHref(p: Pick<PreviewProposal, "kind" | "preview">): string | null {
  const date = typeof p.preview.date === "string" ? p.preview.date : null;
  if (p.kind === "meal") return date ? `/nutrition?date=${date}` : "/nutrition";
  if (p.kind === "water") return date ? `/nutrition?date=${date}` : "/nutrition";
  if (p.kind === "weight") return "/progress";
  if (p.kind === "workout") return "/workout";
  return null;
}

/** Big, clearly pressable choice (≥48px tall, visible press state). */
const choice =
  "flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] px-4 py-2 text-[15px] font-semibold transition active:scale-[.97] active:brightness-90 disabled:opacity-45 disabled:pointer-events-none touch-manipulation";

export function ApprovalCard({ proposal }: { proposal: PreviewProposal }) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | string>(null);
  const [status, setStatus] = useState(proposal.status);
  const [saveMode, setSaveMode] = useState(proposal.saveMode ?? null);
  const pv = proposal.preview as { mealSlot?: string | null; mealSlotInferred?: boolean };
  const [slot, setSlot] = useState<string | null>(pv.mealSlot ?? null);
  const [dups, setDups] = useState<Dup[]>(() => (proposal.possibleDuplicates as Dup[]).filter((d) => d.type === "meal" || d.type === "pending_proposal"));
  const targets = targetMeals(dups);
  const needsResolution = proposal.kind === "meal" && targets.length > 0;
  const who = proposal.assistant?.trim() || "העוזרת";

  async function send(body: Body, label: string) {
    setBusy(label);
    try {
      if (proposal.kind === "meal" && slot && slot !== pv.mealSlot && body.decision === "approve") body.mealSlot = slot;
      const r = await fetch(`/api/connect/manage/proposals/${encodeURIComponent(proposal.proposalId)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = (await r.json().catch(() => ({}))) as { status?: string; error?: string; duplicates?: Dup[]; note?: string | null };
      if (r.ok) {
        setStatus(d.status ?? body.decision);
        if (body.decision === "approve") setSaveMode("user_approved");
        const done: Record<string, string> = {
          approve: body.resolution === "replace" ? "הוחלף ונשמר" : body.resolution === "merge" ? "מוזג לארוחה אחת" : "אושר ונשמר",
          reject: "ההצעה נדחתה",
          undo: d.note === "replaced_not_restored" ? "בוטל. הרישום שהוחלף לא חזר — אפשר להוסיף אותו מחדש ביומן." : "בוטל",
        };
        toast(done[body.decision]);
        router.refresh();
        return;
      }
      if (d.error === "DUPLICATE" && d.duplicates) {
        setDups(d.duplicates);
        toast("כבר רשומה מנה דומה באותה ארוחה. בחרו מה לעשות.", "error");
        return;
      }
      const msg: Record<string, string> = {
        CONFLICT: "הרישום השתנה מאז ההצעה, ולכן התיקון לא נשמר. אפשר לבקש מהעוזרת הצעה מעודכנת.",
        EXPIRED: "פג התוקף של ההצעה",
        ALREADY_DECIDED: "כבר טופלה",
        ALREADY_UNDONE: "כבר בוטל",
        NOT_FOUND: "ההצעה לא נמצאה",
        INVALID: "הנתונים כבר לא תקינים ולא נשמרו",
        BAD_TARGET: "הרישום הקיים השתנה. רעננו ונסו שוב.",
      };
      toast(msg[d.error ?? ""] ?? "הפעולה נכשלה. נסו שוב.", "error");
      router.refresh();
    } catch {
      toast("אין חיבור. נסו שוב.", "error");
    } finally {
      setBusy(null);
    }
  }

  const spin = (key: string, text: string) => (busy === key ? <><Loader2 size={18} className="animate-spin" /> {text}</> : null);
  const saved = status === "approved" || status === "auto_saved";
  const edit = editHref(proposal);

  return (
    <section className="rounded-card bg-surface p-4 shadow-lift" data-testid="approval-card" aria-busy={!!busy}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-bold">
          {status === "pending" ? "הצעת רישום" : "רישום"}: {kindLabel(proposal.kind)}
          <span className="block text-xs font-normal text-muted" data-testid="approval-from">מאת: {who}</span>
        </h2>
        <span className="shrink-0 rounded-pill bg-surface-2 px-2.5 py-0.5 text-xs" data-testid="approval-status">
          {saved ? statusLine(status, saveMode) : STATUS[status] ?? "עודכן"}
        </span>
      </div>
      <ProposalPreview p={{ ...proposal, possibleDuplicates: dups as Array<Record<string, unknown>> }} />

      {status === "pending" && proposal.kind === "meal" && (
        <fieldset className="mt-3" data-testid="slot-picker">
          <legend className="mb-1.5 text-xs text-muted">לאיזו ארוחה לרשום?</legend>
          <div className="grid grid-cols-4 gap-2">
            {SLOTS.map((s) => (
              <button
                key={s.key}
                type="button"
                aria-pressed={slot === s.key}
                onClick={() => setSlot(s.key)}
                className={`${choice} min-h-11 px-2 text-sm ${slot === s.key ? "bg-coral-strong text-on-coral" : "border border-line bg-paper"}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {status === "pending" && needsResolution && (
        <div className="mt-4 space-y-2" data-testid="dup-resolution">
          <p className="text-sm font-semibold">כבר רשום באותה ארוחה. מה לעשות?</p>
          {targets.map((t) => (
            <div key={t.mealId} className="space-y-2 rounded-[14px] bg-paper p-3">
              <p className="text-xs text-muted">רשום: {t.label}</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={!!busy} className={`${choice} bg-coral-strong text-on-coral`} onClick={() => send({ decision: "approve", resolution: "replace", targetMealId: t.mealId }, `replace-${t.mealId}`)} data-testid="dup-replace">
                  {spin(`replace-${t.mealId}`, "מחליף…") ?? "להחליף את הקיים"}
                </button>
                <button type="button" disabled={!!busy} className={`${choice} border border-line bg-surface`} onClick={() => send({ decision: "approve", resolution: "merge", targetMealId: t.mealId }, `merge-${t.mealId}`)} data-testid="dup-merge">
                  {spin(`merge-${t.mealId}`, "ממזג…") ?? "למזג לארוחה אחת"}
                </button>
              </div>
            </div>
          ))}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={!!busy} className={`${choice} border border-line bg-surface`} onClick={() => send({ decision: "approve", resolution: "add" }, "add")} data-testid="dup-add">
              {spin("add", "שומר…") ?? "להוסיף בכל זאת"}
            </button>
            <button type="button" disabled={!!busy} className={`${choice} border border-line bg-surface`} onClick={() => send({ decision: "reject" }, "reject")} data-testid="approval-reject">
              {spin("reject", "דוחה…") ?? "דחייה"}
            </button>
          </div>
        </div>
      )}

      {status === "pending" && !needsResolution && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Button size="lg" className="touch-manipulation active:brightness-90" onClick={() => send({ decision: "approve" }, "approve")} disabled={!!busy} data-testid="approval-approve">
            {spin("approve", "שומר…") ?? "אישור ושמירה"}
          </Button>
          <Button size="lg" variant="secondary" className="touch-manipulation active:brightness-95" onClick={() => send({ decision: "reject" }, "reject")} disabled={!!busy} data-testid="approval-reject">
            {spin("reject", "דוחה…") ?? "דחייה"}
          </Button>
        </div>
      )}

      {saved && proposal.canUndo !== false && (
        <div className="mt-4 grid grid-cols-2 gap-3" data-testid="saved-actions">
          {edit ? (
            <Link href={edit} className={`${choice} border border-line bg-surface`} data-testid="saved-edit">
              <Pencil size={16} /> עריכה
            </Link>
          ) : (
            <span />
          )}
          <button type="button" disabled={!!busy} className={`${choice} border border-line bg-surface`} onClick={() => send({ decision: "undo" }, "undo")} data-testid="saved-undo">
            {spin("undo", "מבטל…") ?? <><Undo2 size={16} /> ביטול</>}
          </button>
        </div>
      )}

      {status === "pending" ? (
        <p className="mt-3 text-xs text-muted">התוקף עד {new Date(proposal.expiresAt).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}. אחרי השמירה אפשר לבטל או לערוך.</p>
      ) : null}
    </section>
  );
}
