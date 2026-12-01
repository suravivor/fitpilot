"use client";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Copy } from "lucide-react";
import { L, newRequestId, type Lang } from "@/lib/i18n-inline";
import { Button } from "../ui/Button";
import { toast } from "../ui/Toast";

export default function CopyDayButton({ lang, fromDate, toDate, label, icon }: { lang: Lang; fromDate: string; toDate: string; label?: string; icon?: ReactNode }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [reqId] = useState(newRequestId);
  return (
    <Button
      variant="secondary"
      className="w-full"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await fetch("/api/meals/copy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientRequestId: reqId, fromDate, toDate }) });
        setBusy(false);
        if (!res.ok) return toast(L(lang, "ההעתקה נכשלה", "Copy failed"), "error");
        const data = (await res.json()) as { copied: number };
        toast(data.copied ? L(lang, `הועתקו ${data.copied} ארוחות`, `${data.copied} meals copied`) : L(lang, "אין מה להעתיק", "Nothing to copy"));
        router.refresh();
      }}
    >
      {icon ?? <Copy size={16} />} {label ?? L(lang, "העתק את אתמול", "Copy yesterday")}
    </Button>
  );
}
