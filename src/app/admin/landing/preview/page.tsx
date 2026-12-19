import { notFound } from "next/navigation";
import { getViewer } from "@/lib/viewer";
import { getDb } from "@/lib/cf";
import { isAdmin } from "@/lib/admin";
import { getAdminLanding } from "@/lib/landing/repo";
import LandingView from "@/components/landing/LandingView";
import { providerConfig } from "@/lib/oauth/flow";

export const runtime = "edge";
export const dynamic = "force-dynamic";
export const metadata = { title: "תצוגה מקדימה · דף נחיתה", robots: { index: false, follow: false } };

// Owner-only preview of the saved draft. The live /welcome page is not affected.
export default async function LandingPreviewPage() {
  const viewer = await getViewer();
  if (!viewer || !isAdmin(viewer.email)) notFound();
  const s = await getAdminLanding(getDb());
  return <LandingView content={s.draft} preview google={!!providerConfig("google")} />;
}
