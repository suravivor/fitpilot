"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ListChecks, ScrollText, ShieldCheck } from "lucide-react";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import { ProposalPreview, kindLabel, type PreviewProposal } from "./ProposalPreview";
import ConnectFlow, { ago, shortScope, toDate, type ConnStatus } from "./ConnectFlow";
import { UPGRADE_SCOPES } from "@/lib/connect/scopes";

type Token = { id: string; name: string; prefix: string; scopes: string[]; createdAt: string; expiresAt: string; lastUsedAt: string | null; status: ConnStatus; missingScope: string | null };
type Action = { tool: string; kind: string; status: string; detail: string | null; token_name: string | null; created_at: string };

const dt = (s: string | null) => (s ? new Date(s.includes("T") ? s : s.replace(" ", "T") + "Z").toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "—");
// Permissions introduced in PRD v1.2 (edit proposals, context for the coach, delivery coordination).
const NEW_SCOPES: readonly string[] = UPGRADE_SCOPES;
const NEW_SCOPES_SINCE = Date.parse("2026-12-06T00:00:00Z");
const STATUS_LABEL: Record<ConnStatus, string> = { waiting: "ממתין לשמירה ב-Vault", verified: "החיבור אומת", expired: "פג תוקף", revoked: "בוטל" };

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="mb-5 rounded-card bg-surface p-4 shadow-lift">
      <h2 className="mb-3 flex items-center gap-2 font-bold">
        <span className="text-coral-strong">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function AssistantsPanel({ scopeLabels }: { scopeLabels: Record<string, string> }) {
  const [presetName, setPresetName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [pending, setPending] = useState<PreviewProposal[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // In-app confirmation (window.confirm is silently suppressed by some browsers and in-app webviews).
  const [confirming, setConfirming] = useState<{ id: string; kind: "upgrade" | "revoke" } | null>(null);
  const [result, setResult] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const [alwaysPhotos, setAlwaysPhotos] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const [t, p, a, ph] = (await Promise.all([
      fetch("/api/connect/manage/tokens").then((r) => r.json()),
      fetch("/api/connect/manage/proposals?status=pending").then((r) => r.json()),
      fetch("/api/connect/manage/actions").then((r) => r.json()),
      fetch("/api/photo-shares/targets").then((r) => (r.ok ? r.json() : { targets: [] })),
    ])) as [{ tokens?: Token[] }, { proposals?: PreviewProposal[] }, { actions?: Action[]; next?: string | null }, { targets?: Array<{ id: string; always: boolean }> }];
    setAlwaysPhotos(new Set((ph.targets ?? []).filter((x) => x.always).map((x) => x.id)));
    setTokens(t.tokens ?? []);
    setPending(p.proposals ?? []);
    setActions(a.actions ?? []);
    setNext(a.next ?? null);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function revoke(t: Token) {
    setBusy(true);
    const r = await fetch(`/api/connect/manage/tokens/${t.id}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    setConfirming(null);
    setResult({ id: t.id, ok: !!r?.ok, text: r?.ok ? "החיבור בוטל. העוזרת כבר לא יכולה לגשת לנתונים." : "הביטול נכשל. בדקו את החיבור לאינטרנט ונסו שוב." });
    toast(r?.ok ? "החיבור בוטל" : "הביטול נכשל", r?.ok ? "ok" : "error");
    load();
  }

  async function rename() {
    if (!renaming || !renaming.name.trim()) return;
    const r = await fetch(`/api/connect/manage/tokens/${renaming.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: renaming.name.trim() }) });
    toast(r.ok ? "השם עודכן" : "העדכון נכשל", r.ok ? "ok" : "error");
    setRenaming(null);
    load();
  }

  async function upgrade(t: Token, missing: string[]) {
    setBusy(true);
    setResult(null);
    let r: Response | null = null;
    try {
      r = await fetch(`/api/connect/manage/tokens/${encodeURIComponent(t.id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ addScopes: missing }) });
    } catch {
      r = null;
    }
    const d = (await r?.json().catch(() => ({}))) as { added?: string[]; error?: string } | undefined;
    setBusy(false);
    setConfirming(null);
    if (r?.ok) {
      const n = d?.added?.length ?? 0;
      const text = n
        ? `נוספו ${n} הרשאות לחיבור "${t.name}". זה אותו מפתח: אין צורך לעדכן את ה-Vault, והתוקף לא השתנה.`
        : `לחיבור "${t.name}" כבר יש את כל ההרשאות החדשות.`;
      setResult({ id: t.id, ok: true, text });
      toast("ההרשאות נוספו לחיבור");
    } else {
      const err = d?.error;
      const text = !r
        ? "אין חיבור לשרת. בדקו את החיבור לאינטרנט ונסו שוב."
        : err === "NOT_FOUND"
          ? "החיבור לא נמצא, בוטל או שפג תוקפו. אפשר ליצור חיבור חדש."
          : err === "UNAUTHENTICATED"
            ? "פג תוקף ההתחברות ל-FitPilot. התחברו מחדש ונסו שוב."
            : err === "FORBIDDEN_ORIGIN"
              ? "הבקשה נחסמה מטעמי אבטחה. פתחו את FitPilot ישירות בדפדפן ונסו שוב."
              : "הוספת ההרשאות נכשלה. נסו שוב בעוד רגע.";
      setResult({ id: t.id, ok: false, text });
      toast("הוספת ההרשאות נכשלה", "error");
    }
    load();
  }

  function reconnect(t: Token) {
    setPresetName(t.name);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function decideSelected(decision: "approve" | "reject") {
    setBusy(true);
    let ok = 0;
    // Each proposal is decided separately and safely; one failure does not affect the others.
    for (const id of selected) {
      const r = await fetch(`/api/connect/manage/proposals/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision }) });
      if (r.ok) ok++;
    }
    setBusy(false);
    setSelected([]);
    toast(`${ok} מתוך ${selected.length} ${decision === "approve" ? "אושרו ונשמרו" : "נדחו"}`, ok === selected.length ? "ok" : "error");
    load();
  }

  async function more() {
    if (!next) return;
    const a = (await fetch(`/api/connect/manage/actions?before=${encodeURIComponent(next)}`).then((r) => r.json())) as { actions?: Action[]; next?: string | null };
    setActions((x) => [...x, ...(a.actions ?? [])]);
    setNext(a.next ?? null);
  }

  return (
    <div>
      <ConnectFlow scopeLabels={scopeLabels} hasVerified={tokens.some((t) => t.status === "verified")} presetName={presetName} onChanged={load} />

      <Section icon={<ListChecks size={18} />} title={`הצעות ממתינות${pending.length ? ` (${pending.length})` : ""}`}>
        {pending.length === 0 ? (
          <p className="text-sm text-muted">אין הצעות שממתינות לאישור.</p>
        ) : (
          <>
            <ul className="space-y-3">
              {pending.map((p) => (
                <li key={p.proposalId} className="rounded-[16px] border border-line p-3">
                  <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" checked={selected.includes(p.proposalId)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, p.proposalId] : s.filter((x) => x !== p.proposalId)))} className="h-5 w-5 accent-[rgb(var(--sage))]" />
                    {kindLabel(p.kind)}
                    {p.assistant ? <span className="font-normal text-muted">· {p.assistant}</span> : null}
                    <Link href={`/connect/approvals/${p.proposalId}`} className="ms-auto text-xs font-medium text-coral-strong">
                      פתיחה
                    </Link>
                  </label>
                  <ProposalPreview p={p} />
                </li>
              ))}
            </ul>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Button onClick={() => decideSelected("approve")} disabled={busy || !selected.length}>
                אישור הנבחרות ({selected.length})
              </Button>
              <Button variant="secondary" onClick={() => decideSelected("reject")} disabled={busy || !selected.length}>
                דחיית הנבחרות
              </Button>
            </div>
          </>
        )}
      </Section>

      <Section icon={<ShieldCheck size={18} />} title="חיבורים">
        {tokens.length === 0 ? (
          <p className="text-sm text-muted">אין חיבורים.</p>
        ) : (
          <ul className="divide-y divide-line">
            {tokens.map((t) => (
              <li key={t.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 text-sm">
                    {renaming?.id === t.id ? (
                      <span className="flex items-center gap-2">
                        <input value={renaming.name} onChange={(e) => setRenaming({ id: t.id, name: e.target.value })} maxLength={40} aria-label="שם החיבור" className="h-10 min-w-0 flex-1 rounded-[12px] border border-line bg-paper px-2" />
                        <Button size="sm" onClick={rename}>שמירה</Button>
                      </span>
                    ) : (
                      <span className="block font-semibold">
                        {t.name} <span className="ltr text-xs font-normal text-muted">{t.prefix}…</span>
                      </span>
                    )}
                    <span className={`mt-0.5 block text-xs font-semibold ${t.status === "verified" ? "text-sage" : "text-muted"}`} data-testid="token-status">
                      {STATUS_LABEL[t.status]}
                      {t.status === "verified" ? ` · פעילות אחרונה: ${ago(t.lastUsedAt)}` : ""}
                    </span>
                    <span className="block text-xs text-muted">
                      נוצר {dt(t.createdAt)} · תוקף עד {dt(t.expiresAt)} · {t.scopes.length} הרשאות
                    </span>
                    {alwaysPhotos.has(t.id) && (
                      <span className="mt-1 flex items-center gap-2 text-xs" data-testid="photos-always">
                        תמונות ארוחה נשלחות אליה תמיד ·
                        <button
                          className="font-medium text-coral-strong underline"
                          onClick={async () => {
                            const r = await fetch(`/api/photo-shares/prefs/${encodeURIComponent(t.id)}`, { method: "DELETE" });
                            if (r.ok) setAlwaysPhotos((x) => new Set([...x].filter((y) => y !== t.id)));
                          }}
                          data-testid="photos-always-stop"
                        >
                          להפסיק
                        </button>
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 flex-col gap-1.5">
                    {(t.status === "waiting" || t.status === "verified") && (
                      <>
                        <Button size="sm" variant="secondary" onClick={() => setConfirming({ id: t.id, kind: "revoke" })} data-testid="revoke-open">ביטול חיבור</Button>
                        {renaming?.id !== t.id && (
                          <button onClick={() => setRenaming({ id: t.id, name: t.name })} className="text-xs text-muted underline">
                            שינוי שם
                          </button>
                        )}
                      </>
                    )}
                    {(t.status === "expired" || t.status === "revoked") && (
                      <Button size="sm" variant="secondary" onClick={() => reconnect(t)}>חיבור מחדש</Button>
                    )}
                  </span>
                </div>
                {(t.status === "waiting" || t.status === "verified") && (() => {
                  // Offer only the permissions added after this key was created; never re-nag about scopes the user left out on purpose.
                  const missing = NEW_SCOPES.filter((sc) => !t.scopes.includes(sc) && toDate(t.createdAt).getTime() < NEW_SCOPES_SINCE);
                  if (!missing.length) return null;
                  const open = confirming?.id === t.id && confirming.kind === "upgrade";
                  return (
                    <div className="mt-2 rounded-[12px] bg-surface-2 p-3 text-sm" data-testid="scope-upgrade">
                      <p>{`יש ${missing.length} הרשאות חדשות שאין לחיבור הזה.`}</p>
                      {!open ? (
                        <Button size="sm" className="mt-2 w-full" onClick={() => { setResult(null); setConfirming({ id: t.id, kind: "upgrade" }); }} data-testid="scope-upgrade-open">
                          הוספת ההרשאות
                        </Button>
                      ) : (
                        <div className="mt-2" data-testid="scope-upgrade-confirm">
                          <p className="font-semibold">להוסיף לחיבור "{t.name}":</p>
                          <ul className="mt-1 list-disc space-y-0.5 ps-5">
                            {missing.map((m) => (
                              <li key={m}>{scopeLabels[m] ?? m}</li>
                            ))}
                          </ul>
                          <p className="mt-2 text-xs text-muted">אותו מפתח, אותו Vault ואותו תוקף. ההרשאות הקיימות לא משתנות, וכל שינוי נתונים עדיין מחייב את אישורך.</p>
                          <div className="mt-3 grid grid-cols-2 gap-2">
                            <Button onClick={() => upgrade(t, missing)} disabled={busy} data-testid="scope-upgrade-confirm-btn">
                              {busy ? "מוסיף…" : "הוספה"}
                            </Button>
                            <Button variant="secondary" onClick={() => setConfirming(null)} disabled={busy}>
                              ביטול
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
                {confirming?.id === t.id && confirming.kind === "revoke" && (
                  <div className="mt-2 rounded-[12px] bg-coral-soft p-3 text-sm" data-testid="revoke-confirm">
                    <p>לבטל את החיבור "{t.name}"? העוזרת תאבד גישה מיד. החשבון והנתונים שלך לא יושפעו.</p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Button onClick={() => revoke(t)} disabled={busy}>ביטול החיבור</Button>
                      <Button variant="secondary" onClick={() => setConfirming(null)} disabled={busy}>חזרה</Button>
                    </div>
                  </div>
                )}
                {result?.id === t.id && (
                  <p role="status" className={`mt-2 rounded-[12px] p-3 text-sm ${result.ok ? "bg-sage-soft text-sage" : "bg-coral-soft"}`} data-testid="token-result">
                    {result.text}
                  </p>
                )}
                {(t.status === "waiting" || t.status === "verified") && t.missingScope && (
                  <p className="mt-2 rounded-[12px] bg-coral-soft p-2 text-xs">העוזרת ניסתה להשתמש ב{shortScope(scopeLabels, t.missingScope)}, ואין לחיבור הרשאה לזה.</p>
                )}
                {(t.status === "expired" || t.status === "revoked") && (
                  <p className="mt-2 text-xs text-muted">אם העוזרת עדיין משתמשת במפתח הקודם, צרו חיבור חדש ועדכנו את ה-Vault.</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section icon={<ScrollText size={18} />} title="יומן פעולות">
        {actions.length === 0 ? (
          <p className="text-sm text-muted">אין פעולות עדיין.</p>
        ) : (
          <>
            <ul className="divide-y divide-line text-sm">
              {actions.map((a, i) => (
                <li key={i} className="flex items-start justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="ltr block font-mono text-xs">{a.tool}</span>
                    <span className="block text-xs text-muted">
                      {a.token_name ?? "אתה"} · {a.kind}
                      {a.detail ? ` · ${a.detail}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-end text-xs text-muted">
                    {a.status === "ok" ? "הצליח" : "נכשל"}
                    <span className="block">{dt(a.created_at)}</span>
                  </span>
                </li>
              ))}
            </ul>
            {next && (
              <Button variant="secondary" size="sm" className="mt-2" onClick={more}>
                עוד
              </Button>
            )}
          </>
        )}
      </Section>
    </div>
  );
}
