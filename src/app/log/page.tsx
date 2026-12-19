import { requirePageViewer } from "@/lib/viewer";
import LogHub from "@/components/food/LogHub";
import { isValidDateStr } from "@/lib/time";

export const runtime = "edge";

export default async function LogPage({ searchParams }: { searchParams: { slot?: string; date?: string; tab?: string } }) {
  const viewer = await requirePageViewer();
  const slot = ["breakfast", "lunch", "dinner", "snack"].includes(searchParams.slot ?? "") ? (searchParams.slot as "breakfast") : null;
  const date = isValidDateStr(searchParams.date) ? searchParams.date : null;
  const tab = ["search", "quick", "saved", "barcode", "voice"].includes(searchParams.tab ?? "") ? (searchParams.tab as "search") : "search";
  return <LogHub lang={viewer.locale} slot={slot} date={date} initialTab={tab} />;
}
