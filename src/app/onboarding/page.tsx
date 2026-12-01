import { redirect } from "next/navigation";
import { requirePageViewer } from "@/lib/viewer";
import OnboardingFlow from "@/components/onboarding/OnboardingFlow";

export const runtime = "edge";

export default async function OnboardingPage() {
  const viewer = await requirePageViewer({ allowIncompleteOnboarding: true });
  if (viewer.profile.onboarding_completed_at) redirect("/");
  return <OnboardingFlow lang={viewer.locale} initialName={viewer.displayName ?? ""} />;
}
