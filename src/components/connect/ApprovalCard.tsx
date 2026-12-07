"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";
import { ProposalPreview, STATUS, kindLabel, type PreviewProposal } from "./ProposalPreview";

export function ApprovalCard({ proposal }: { proposal: PreviewProposal }) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "approve" | "reject">(null);
  const [status, setStatus] = useState(proposal.status);

  async function decide(decision: "approve" | "reject") {
    setBusy(decision);
    try {
      const r = await fetch(`/api/connect/manage/proposals/${encodeURIComponent(proposal.proposalId)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const d = (await r.json().catch(() => ({}))) as { status?: string; error?: string };
      if (r.ok) {
        setStatus(d.status ?? decision);
        toast(decision === "approve" ? "אושר ונשמר" : "ההצעה נדחתה");
        router.refresh();
      } else {
        const msg: Record<string, string> = { CONFLICT: "הרישום השתנה מאז ההצעה, ולכן התיקון לא נשמר. אפשר לבקש מהעוזרת הצעה מעודכנת.", EXPIRED: "פג התוקף של ההצעה", ALREADY_DECIDED: "כבר טופלה", NOT_FOUND: "ההצעה לא נמצאה", INVALID: "הנתונים כבר לא תקינים ולא נשמרו" };
        toast(msg[d.error ?? ""] ?? "הפעולה נכשלה", "error");
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-card bg-surface p-4 shadow-lift">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-bold">
          הצעת רישום: {kindLabel(proposal.kind)}
          {proposal.assistant ? <span className="block text-xs font-normal text-muted">מאת: {proposal.assistant}</span> : null}
        </h2>
        <span className="shrink-0 rounded-pill bg-surface-2 px-2.5 py-0.5 text-xs">{STATUS[status] ?? status}</span>
      </div>
      <ProposalPreview p={proposal} />
      {status === "pending" ? (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Button onClick={() => decide("approve")} disabled={!!busy}>
            {busy === "approve" ? "שומר…" : "אישור ושמירה"}
          </Button>
          <Button variant="secondary" onClick={() => decide("reject")} disabled={!!busy}>
            {busy === "reject" ? "דוחה…" : "דחייה"}
          </Button>
        </div>
      ) : null}
      <p className="mt-3 text-xs text-muted">רק אישור כאן, כשאתה מחובר ל-FitPilot, שומר את הרישום. תוקף ההצעה: עד {new Date(proposal.expiresAt).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}.</p>
    </section>
  );
}
