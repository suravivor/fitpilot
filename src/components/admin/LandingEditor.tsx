"use client";
// Small editor for the landing page content. Draft → preview → publish.
// The live page changes only on "פרסום".
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ExternalLink, Eye, EyeOff, Plus, Trash2, Undo2 } from "lucide-react";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import { useConfirm } from "../ui/useConfirm";
import {
  FEATURE_STATUSES,
  ICONS,
  SECTION_LABEL,
  STATUS_LABEL,
  isSafeHref,
  type LandingContent,
  type SectionKey,
} from "@/lib/landing/schema";
import type { AdminLandingState } from "@/lib/landing/repo";

const ICON_LABEL: Record<(typeof ICONS)[number], string> = {
  coach: "שיחה",
  food: "צלחת",
  protein: "חלבון",
  workout: "משקולת",
  today: "שמש",
  camera: "מצלמה",
  bell: "פעמון",
  chart: "גרף",
};

const REASON: Record<string, string> = {
  NO_MARKUP: "אי אפשר להשתמש בתווים < או >.",
  UNSAFE_LINK: "קישור לא תקין. אפשר להשתמש בכתובת פנימית כמו /signup, בכתובת https://… או ב-mailto:.",
};

function move<T>(arr: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (j < 0 || j >= arr.length) return arr;
  const a = [...arr];
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}
const uid = () => Math.random().toString(36).slice(2, 10);

function Field({ label, value, onChange, max, long }: { label: string; value: string; onChange: (v: string) => void; max: number; long?: boolean }) {
  const bad = /[<>]/.test(value);
  const cls = `w-full rounded-[12px] border bg-paper px-3 py-2 ${bad ? "border-coral-strong" : "border-line"}`;
  return (
    <label className="block">
      <span className="mb-1 flex justify-between text-sm font-medium">
        {label}
        <span className={`text-xs ${value.length > max ? "text-coral-strong" : "text-muted"}`}>
          {value.length}/{max}
        </span>
      </span>
      {long ? <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={3} className={cls} /> : <input value={value} onChange={(e) => onChange(e.target.value)} className={`h-11 ${cls}`} />}
      {bad && <span className="mt-1 block text-xs text-coral-strong">{REASON.NO_MARKUP}</span>}
    </label>
  );
}

function LinkField({ label, value, onChange, optional }: { label: string; value: { label: string; href: string } | null; onChange: (v: { label: string; href: string } | null) => void; optional?: boolean }) {
  if (!value)
    return (
      <button className="text-sm font-medium text-coral-strong" onClick={() => onChange({ label: "", href: "/" })}>
        + הוספת {label}
      </button>
    );
  const ok = isSafeHref(value.href);
  return (
    <div className="rounded-[12px] bg-surface-2 p-3">
      <div className="mb-2 flex items-center justify-between text-sm font-semibold">
        {label}
        {optional && (
          <button className="text-xs font-normal text-muted underline" onClick={() => onChange(null)}>
            הסרה
          </button>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="טקסט הכפתור" value={value.label} max={40} onChange={(l) => onChange({ ...value, label: l })} />
        <label className="block">
          <span className="mb-1 block text-sm font-medium">לאן הכפתור מוביל</span>
          <input dir="ltr" value={value.href} onChange={(e) => onChange({ ...value, href: e.target.value })} className={`h-11 w-full rounded-[12px] border bg-paper px-3 ${ok ? "border-line" : "border-coral-strong"}`} />
          {!ok && <span className="mt-1 block text-xs text-coral-strong">{REASON.UNSAFE_LINK}</span>}
        </label>
      </div>
    </div>
  );
}

function ItemBar({ i, n, onMove, onRemove }: { i: number; n: number; onMove: (d: -1 | 1) => void; onRemove: () => void }) {
  return (
    <span className="flex items-center gap-1">
      <button aria-label="למעלה" disabled={i === 0} onClick={() => onMove(-1)} className="grid h-8 w-8 place-items-center rounded-[10px] disabled:opacity-30">
        <ArrowUp size={16} />
      </button>
      <button aria-label="למטה" disabled={i === n - 1} onClick={() => onMove(1)} className="grid h-8 w-8 place-items-center rounded-[10px] disabled:opacity-30">
        <ArrowDown size={16} />
      </button>
      <button aria-label="מחיקה" onClick={onRemove} className="grid h-8 w-8 place-items-center rounded-[10px] text-coral-strong">
        <Trash2 size={16} />
      </button>
    </span>
  );
}

function TextList({ label, items, max, onChange, addLabel }: { label: string; items: string[]; max: number; onChange: (v: string[]) => void; addLabel: string }) {
  return (
    <div className="space-y-2">
      {items.map((t, i) => (
        <div key={i} className="rounded-[12px] border border-line p-2">
          <div className="mb-1 flex items-center justify-between text-xs text-muted">
            {label} {i + 1}
            <ItemBar i={i} n={items.length} onMove={(d) => onChange(move(items, i, d))} onRemove={() => onChange(items.filter((_, j) => j !== i))} />
          </div>
          <Field label="" value={t} max={max} long onChange={(v) => onChange(items.map((x, j) => (j === i ? v : x)))} />
        </div>
      ))}
      <button className="flex items-center gap-1 text-sm font-medium text-coral-strong" onClick={() => onChange([...items, ""])}>
        <Plus size={14} /> {addLabel}
      </button>
    </div>
  );
}

export default function LandingEditor({ initial }: { initial: AdminLandingState }) {
  const [state, setState] = useState(initial);
  const [c, setC] = useState<LandingContent>(initial.draft);
  const [unsaved, setUnsaved] = useState(false);
  const [open, setOpen] = useState<SectionKey | null>("hero");
  const [busy, setBusy] = useState(false);
  const [ask, confirmNode] = useConfirm();

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (unsaved) e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [unsaved]);

  function edit(fn: (d: LandingContent) => void) {
    setC((prev) => {
      const d = structuredClone(prev);
      fn(d);
      return d;
    });
    setUnsaved(true);
  }

  async function save(quiet = false): Promise<boolean> {
    setBusy(true);
    const r = await fetch("/api/admin/landing", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: c }) });
    const d = (await r.json().catch(() => ({}))) as { state?: AdminLandingState; path?: string; reason?: string };
    setBusy(false);
    if (!r.ok || !d.state) {
      const where = d.path ? ` (${d.path})` : "";
      toast(`${REASON[d.reason ?? ""] ?? "השמירה נכשלה. בדקו שהטקסטים לא ארוכים מדי."}${where}`, "error");
      return false;
    }
    setState(d.state);
    setUnsaved(false);
    if (!quiet) toast("הטיוטה נשמרה. האתר החי לא השתנה.");
    return true;
  }

  async function action(a: "publish" | "discard" | "undo") {
    if (a === "publish" && (unsaved || !state.hasDraft) && !(await save(true))) return;
    if (a === "publish" && !(await ask({ message: "לפרסם את הטיוטה? השינויים יופיעו מיד בדף הנחיתה.", confirmLabel: "פרסום" }))) return;
    if (a === "discard" && !(await ask({ message: "לבטל את כל השינויים בטיוטה ולחזור לגרסה שמופיעה באתר?", confirmLabel: "ביטול השינויים" }))) return;
    if (a === "undo" && !(await ask({ message: "להחזיר את דף הנחיתה לגרסה שפורסמה לפני הפרסום האחרון?", confirmLabel: "החזרה" }))) return;
    setBusy(true);
    const r = await fetch("/api/admin/landing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: a }) });
    const d = (await r.json().catch(() => ({}))) as { state?: AdminLandingState; error?: string };
    setBusy(false);
    if (!r.ok || !d.state) return toast(d.error === "NO_DRAFT" ? "אין טיוטה שמורה לפרסום." : "הפעולה נכשלה", "error");
    setState(d.state);
    setC(d.state.draft);
    setUnsaved(false);
    toast(a === "publish" ? "פורסם. דף הנחיתה מעודכן." : a === "undo" ? "הגרסה הקודמת הוחזרה לאתר." : "השינויים בטיוטה בוטלו.");
  }

  async function preview() {
    const w = window.open("about:blank", "_blank");
    if (unsaved && !(await save(true))) return w?.close();
    if (w) w.location.href = "/admin/landing/preview";
  }

  const status = unsaved
    ? "יש שינויים שלא נשמרו"
    : state.dirty
      ? "טיוטה שמורה שעוד לא פורסמה"
      : state.publishedAt
        ? "האתר מציג את הגרסה האחרונה"
        : "האתר מציג את תוכן ברירת המחדל";

  const sectionBody: Record<SectionKey, () => JSX.Element> = {
    notice: () => (
      <div className="space-y-3">
        <Field label="טקסט ההודעה (מוצג בראש הדף)" value={c.notice.text} max={240} long onChange={(v) => edit((d) => void (d.notice.text = v))} />
        <LinkField label="קישור בהודעה" optional value={c.notice.link} onChange={(v) => edit((d) => void (d.notice.link = v))} />
      </div>
    ),
    hero: () => (
      <div className="space-y-3">
        <Field label="כותרת ראשית" value={c.hero.title} max={80} onChange={(v) => edit((d) => void (d.hero.title = v))} />
        <Field label="כותרת משנה" value={c.hero.subtitle} max={240} long onChange={(v) => edit((d) => void (d.hero.subtitle = v))} />
        <Field label="פסקת פתיחה" value={c.hero.intro} max={400} long onChange={(v) => edit((d) => void (d.hero.intro = v))} />
        <LinkField label="כפתור ראשי" value={c.hero.primaryCta} onChange={(v) => v && edit((d) => void (d.hero.primaryCta = v))} />
        <LinkField label="כפתור משני" optional value={c.hero.secondaryCta} onChange={(v) => edit((d) => void (d.hero.secondaryCta = v))} />
      </div>
    ),
    features: () => (
      <div className="space-y-3">
        <Field label="כותרת האזור" value={c.features.title} max={80} onChange={(v) => edit((d) => void (d.features.title = v))} />
        {c.features.items.map((f, i) => (
          <div key={f.id} className="rounded-[12px] border border-line p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">כרטיס {i + 1}</span>
              <ItemBar i={i} n={c.features.items.length} onMove={(dd) => edit((d) => void (d.features.items = move(d.features.items, i, dd)))} onRemove={() => edit((d) => void d.features.items.splice(i, 1))} />
            </div>
            <div className="space-y-2">
              <Field label="כותרת" value={f.title} max={60} onChange={(v) => edit((d) => void (d.features.items[i].title = v))} />
              <Field label="תיאור" value={f.text} max={240} long onChange={(v) => edit((d) => void (d.features.items[i].text = v))} />
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-sm font-medium">
                  סטטוס
                  <select value={f.status} onChange={(e) => edit((d) => void (d.features.items[i].status = e.target.value as typeof f.status))} className="mt-1 h-11 w-full rounded-[12px] border border-line bg-paper px-2">
                    {FEATURE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-medium">
                  סמל
                  <select value={f.icon} onChange={(e) => edit((d) => void (d.features.items[i].icon = e.target.value))} className="mt-1 h-11 w-full rounded-[12px] border border-line bg-paper px-2">
                    {ICONS.map((s) => (
                      <option key={s} value={s}>
                        {ICON_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {f.status === "dev" && <p className="text-xs text-muted">כרטיס בסטטוס "בפיתוח" לא מוצג באתר.</p>}
            </div>
          </div>
        ))}
        <button className="flex items-center gap-1 text-sm font-medium text-coral-strong" onClick={() => edit((d) => void d.features.items.push({ id: uid(), icon: "coach", title: "", text: "", status: "available" }))}>
          <Plus size={14} /> הוספת כרטיס
        </button>
      </div>
    ),
    unique: () => (
      <div className="space-y-3">
        <Field label="כותרת האזור" value={c.unique.title} max={80} onChange={(v) => edit((d) => void (d.unique.title = v))} />
        {c.unique.items.map((u, i) => (
          <div key={u.id} className="rounded-[12px] border border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">יתרון {i + 1}</span>
              <ItemBar i={i} n={c.unique.items.length} onMove={(dd) => edit((d) => void (d.unique.items = move(d.unique.items, i, dd)))} onRemove={() => edit((d) => void d.unique.items.splice(i, 1))} />
            </div>
            <Field label="כותרת" value={u.title} max={60} onChange={(v) => edit((d) => void (d.unique.items[i].title = v))} />
            <div className="mt-2">
              <Field label="תיאור" value={u.text} max={240} long onChange={(v) => edit((d) => void (d.unique.items[i].text = v))} />
            </div>
          </div>
        ))}
        <button className="flex items-center gap-1 text-sm font-medium text-coral-strong" onClick={() => edit((d) => void d.unique.items.push({ id: uid(), title: "", text: "" }))}>
          <Plus size={14} /> הוספת יתרון
        </button>
      </div>
    ),
    instinct: () => (
      <div className="space-y-3">
        <label className="block text-sm font-medium">
          סטטוס החיבור באתר
          <select value={c.instinct.status} onChange={(e) => edit((d) => void (d.instinct.status = e.target.value as typeof c.instinct.status))} className="mt-1 h-11 w-full rounded-[12px] border border-line bg-paper px-2">
            {FEATURE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          {c.instinct.status === "dev" && <span className="mt-1 block text-xs text-muted">בסטטוס "בפיתוח" האזור לא מוצג באתר.</span>}
        </label>
        <Field label="כותרת" value={c.instinct.title} max={100} onChange={(v) => edit((d) => void (d.instinct.title = v))} />
        <TextList label="פסקה" items={c.instinct.paragraphs} max={400} addLabel="הוספת פסקה" onChange={(v) => edit((d) => void (d.instinct.paragraphs = v))} />
        <LinkField label="כפתור" optional value={c.instinct.cta} onChange={(v) => edit((d) => void (d.instinct.cta = v))} />
      </div>
    ),
    steps: () => (
      <div className="space-y-3">
        <Field label="כותרת האזור" value={c.steps.title} max={80} onChange={(v) => edit((d) => void (d.steps.title = v))} />
        {c.steps.items.map((s, i) => (
          <div key={s.id} className="rounded-[12px] border border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">שלב {i + 1}</span>
              <ItemBar i={i} n={c.steps.items.length} onMove={(dd) => edit((d) => void (d.steps.items = move(d.steps.items, i, dd)))} onRemove={() => edit((d) => void d.steps.items.splice(i, 1))} />
            </div>
            <Field label="כותרת" value={s.title} max={60} onChange={(v) => edit((d) => void (d.steps.items[i].title = v))} />
            <div className="mt-2">
              <Field label="הסבר" value={s.text} max={240} long onChange={(v) => edit((d) => void (d.steps.items[i].text = v))} />
            </div>
          </div>
        ))}
        <button className="flex items-center gap-1 text-sm font-medium text-coral-strong" onClick={() => edit((d) => void d.steps.items.push({ id: uid(), title: "", text: "" }))}>
          <Plus size={14} /> הוספת שלב
        </button>
      </div>
    ),
    faq: () => (
      <div className="space-y-3">
        <Field label="כותרת האזור" value={c.faq.title} max={80} onChange={(v) => edit((d) => void (d.faq.title = v))} />
        {c.faq.items.map((f, i) => (
          <div key={f.id} className="rounded-[12px] border border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">שאלה {i + 1}</span>
              <ItemBar i={i} n={c.faq.items.length} onMove={(dd) => edit((d) => void (d.faq.items = move(d.faq.items, i, dd)))} onRemove={() => edit((d) => void d.faq.items.splice(i, 1))} />
            </div>
            <Field label="שאלה" value={f.q} max={160} onChange={(v) => edit((d) => void (d.faq.items[i].q = v))} />
            <div className="mt-2">
              <Field label="תשובה" value={f.a} max={600} long onChange={(v) => edit((d) => void (d.faq.items[i].a = v))} />
            </div>
          </div>
        ))}
        <button className="flex items-center gap-1 text-sm font-medium text-coral-strong" onClick={() => edit((d) => void d.faq.items.push({ id: uid(), q: "", a: "" }))}>
          <Plus size={14} /> הוספת שאלה
        </button>
      </div>
    ),
    trust: () => (
      <div className="space-y-3">
        <Field label="כותרת האזור" value={c.trust.title} max={80} onChange={(v) => edit((d) => void (d.trust.title = v))} />
        <TextList label="הבהרה" items={c.trust.items} max={240} addLabel="הוספת הבהרה" onChange={(v) => edit((d) => void (d.trust.items = v))} />
      </div>
    ),
  };

  return (
    <div className="pb-6" data-testid="landing-editor">
      {confirmNode}
      <div className="sticky top-0 z-10 -mx-1 mb-4 rounded-card border border-line bg-paper/95 px-3 pb-3 pt-2 shadow-lift backdrop-blur">
        <div>
          <p className={`mb-2 text-center text-xs ${unsaved || state.dirty ? "font-semibold text-coral-strong" : "text-muted"}`} data-testid="landing-status">
            {status}
          </p>
          <div className="grid grid-cols-3 gap-2">
            <Button variant="secondary" onClick={() => save()} disabled={busy || !unsaved} data-testid="landing-save">
              שמירת טיוטה
            </Button>
            <Button variant="secondary" onClick={preview} disabled={busy} data-testid="landing-preview">
              תצוגה מקדימה
            </Button>
            <Button onClick={() => action("publish")} disabled={busy || (!unsaved && !state.dirty && !!state.publishedAt)} data-testid="landing-publish">
              פרסום
            </Button>
          </div>
        </div>
      </div>
      {!state.tableReady && (
        <p className="mb-4 rounded-card bg-coral-soft p-3 text-sm">טבלת התוכן עוד לא קיימת במסד הנתונים (מיגרציה 0010). הדף הציבורי מציג את תוכן ברירת המחדל.</p>
      )}

      <ul className="space-y-3">
        {c.order.map((k, i) => {
          const visible = c[k].visible;
          return (
            <li key={k} className="rounded-card bg-surface shadow-lift" data-testid={`section-${k}`}>
              <div className="flex items-center gap-1 p-2 ps-4">
                <button onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k} className="flex min-w-0 flex-1 items-center gap-2 py-2 text-start font-semibold">
                  <ChevronDown size={18} className={`shrink-0 transition-transform ${open === k ? "rotate-180" : ""}`} />
                  <span className={visible ? "" : "text-muted line-through"}>{SECTION_LABEL[k]}</span>
                </button>
                <button
                  aria-label={visible ? "הסתרת האזור" : "הצגת האזור"}
                  title={visible ? "מוצג באתר. לחיצה תסתיר" : "מוסתר. לחיצה תציג"}
                  onClick={() => edit((d) => void (d[k].visible = !d[k].visible))}
                  className={`grid h-10 w-10 place-items-center rounded-[12px] ${visible ? "text-sage" : "text-muted"}`}
                  data-testid={`toggle-${k}`}
                >
                  {visible ? <Eye size={18} /> : <EyeOff size={18} />}
                </button>
                <button aria-label="הזזת האזור למעלה" disabled={i === 0} onClick={() => edit((d) => void (d.order = move(d.order, i, -1)))} className="grid h-10 w-10 place-items-center rounded-[12px] disabled:opacity-30">
                  <ArrowUp size={18} />
                </button>
                <button aria-label="הזזת האזור למטה" disabled={i === c.order.length - 1} onClick={() => edit((d) => void (d.order = move(d.order, i, 1)))} className="grid h-10 w-10 place-items-center rounded-[12px] disabled:opacity-30">
                  <ArrowDown size={18} />
                </button>
              </div>
              {open === k && <div className="border-t border-line p-4">{sectionBody[k]()}</div>}
            </li>
          );
        })}
        <li className="rounded-card bg-surface p-4 shadow-lift">
          <div className="mb-2 font-semibold">תחתית הדף</div>
          <TextList label="שורה" items={c.footer.lines} max={240} addLabel="הוספת שורה" onChange={(v) => edit((d) => void (d.footer.lines = v))} />
        </li>
      </ul>

      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        {state.dirty && !unsaved && (
          <button onClick={() => action("discard")} className="text-muted underline" disabled={busy}>
            ביטול השינויים בטיוטה
          </button>
        )}
        {state.canUndoPublish && (
          <button onClick={() => action("undo")} className="flex items-center gap-1 text-muted underline" disabled={busy}>
            <Undo2 size={14} /> החזרת הגרסה הקודמת לאתר
          </button>
        )}
        <a href="/welcome" target="_blank" rel="noopener" className="flex items-center gap-1 text-muted underline">
          <ExternalLink size={14} /> פתיחת האתר החי
        </a>
      </div>

    </div>
  );
}
