import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { connectEnabled } from "@/lib/connect/config";
import { publicProposal, type ProposalRow } from "@/lib/connect/proposals";
import AppShell, { PageHeader } from "@/components/AppShell";
import { ApprovalCard } from "@/components/connect/ApprovalCard";

export const runtime = "edge";
export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

// Requires a signed-in session (redirects to /login). The id in the URL is not a
// credential: a proposal is shown only to the user who owns it.
export default async function ApprovalPage({ params }: { params: { id: string } }) {
  const viewer = await requirePageViewer();
  if (!connectEnabled()) notFound();
  const row = await getDb()
    .prepare(`SELECT p.*, t.name AS token_name FROM assistant_proposals p LEFT JOIN assistant_tokens t ON t.id = p.token_id WHERE p.id = ? AND p.user_id = ?`)
    .bind(params.id, viewer.userId)
    .first<ProposalRow & { token_name: string | null }>();
  if (!row) notFound();
  const proposal = { ...publicProposal(row), assistant: row.token_name };
  return (
    <AppShell lang={viewer.locale} active={null}>
      <PageHeader title="אישור רישום" back={{ href: "/settings/assistants", label: "עוזרות מחוברות" }} />
      <ApprovalCard proposal={proposal} />
      <p className="mt-4 text-center text-sm">
        <Link href="/settings/assistants" className="font-medium text-coral-strong">
          כל ההצעות הממתינות
        </Link>
      </p>
    </AppShell>
  );
}
