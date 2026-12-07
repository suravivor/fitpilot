import type { Metadata } from "next";
import { getDb } from "@/lib/cf";
import { getPublishedLanding } from "@/lib/landing/repo";
import LandingView from "@/components/landing/LandingView";
import { providerConfig } from "@/lib/oauth/flow";

export const runtime = "edge";
// Published content is read on each request (one D1 query) so a publish in
// /admin/landing shows immediately, with no build or deploy.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "FitPilot — המאמן האישי שלך לכושר ולתזונה",
  description: "אימונים, תזונה, התקדמות והרגלים במקום אחד, עם מאמן אישי שמכיר את הנתונים שלך ואומר לך מה הצעד הבא.",
  openGraph: {
    title: "FitPilot — המאמן האישי שלך לכושר ולתזונה",
    description: "אימונים, תזונה, התקדמות והרגלים במקום אחד, עם מאמן אישי שמכיר את הנתונים שלך.",
    locale: "he_IL",
    type: "website",
  },
};

function db(): D1Database | null {
  try {
    return getDb();
  } catch {
    return null;
  }
}

export default async function WelcomePage() {
  const { content } = await getPublishedLanding(db());
  return <LandingView content={content} google={!!providerConfig("google")} />;
}
