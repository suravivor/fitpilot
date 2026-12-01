import { requirePageViewer } from "@/lib/viewer";
import PhotoFlow from "@/components/food/PhotoFlow";

export const runtime = "edge";

export default async function PhotoPage({ searchParams }: { searchParams: { slot?: string } }) {
  const viewer = await requirePageViewer();
  const slot = ["breakfast", "lunch", "dinner", "snack"].includes(searchParams.slot ?? "") ? (searchParams.slot as "breakfast") : null;
  return <PhotoFlow lang={viewer.locale} slot={slot} />;
}
