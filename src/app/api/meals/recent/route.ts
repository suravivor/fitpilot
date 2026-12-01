import { getDb } from "@/lib/cf";
import { json, withViewer } from "@/lib/api";
import { recentMeals } from "@/lib/repo/meals";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer }) => json({ meals: await recentMeals(getDb(), viewer.userId, 8) }));
