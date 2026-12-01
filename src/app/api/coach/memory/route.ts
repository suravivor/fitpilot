import { z } from "zod";
import { getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { addMemory, listMemory } from "@/lib/repo/coach";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer }) => json({ memory: await listMemory(getDb(), viewer.userId) }));

const schema = z.object({ content: z.string().trim().min(3).max(300), kind: z.enum(["preference", "constraint", "note"]).default("note") });

export const POST = withViewer(async ({ viewer, req }) => {
  const b = await readJson(req, schema);
  const id = await addMemory(getDb(), viewer.userId, b.kind, b.content, "user");
  return json({ ok: true, id }, 201);
});
