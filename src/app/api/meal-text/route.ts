import { z } from "zod";
import { getAi, getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { getCorrections, matchCandidates } from "@/lib/repo/foods";
import { analyze, detectFromText, naiveSplit } from "@/lib/food/analyze";

export const runtime = "edge";

const schema = z.object({ text: z.string().trim().min(2).max(500) });

/** Typed or spoken description ("2 ביצים, פיתה וכף טחינה") → items to confirm. */
export const POST = withViewer(async ({ viewer, req }) => {
  const { text } = await readJson(req, schema);
  const db = getDb();
  const detection = await detectFromText(getAi(), text);
  const items = detection.parsed?.items.length ? detection.parsed.items : naiveSplit(text);
  const [foods, corrections] = await Promise.all([
    matchCandidates(db, viewer.userId, items.map((i) => i.name_he)),
    getCorrections(db, viewer.userId, items.map((i) => i.name_he)),
  ]);
  const analysis = analyze(items, foods, corrections, viewer.locale);
  return json({ status: items.length ? "OK" : "EMPTY", usedModel: detection.model, analysis });
});
