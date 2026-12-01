import { requirePageViewer } from "@/lib/viewer";
import WorkoutSession from "@/components/workout/WorkoutSession";

export const runtime = "edge";

export default async function SessionPage({ searchParams }: { searchParams: { day?: string; free?: string } }) {
  const viewer = await requirePageViewer();
  return <WorkoutSession lang={viewer.locale} dayId={searchParams.day ?? null} free={searchParams.free === "1"} />;
}
