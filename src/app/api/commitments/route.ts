import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { listCommitments, setCommitment } from "@/lib/repo/coach";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer }) => json({ commitments: await listCommitments(getDb(), viewer.userId) }));

const schema = z.object({
  kind: z.enum(["workouts_per_week", "weigh_ins_per_week", "log_days_per_week"]),
  target: z.number().min(0).max(7).nullable(),
});

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  await setCommitment(getDb(), viewer.userId, b.kind, b.target);
  return json({ ok: true });
});
