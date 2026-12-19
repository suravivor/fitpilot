import { z } from "zod";
import { getAi, getDb } from "@/lib/cf";
import { json, readJson, withViewer } from "@/lib/api";
import { addMemory, addMessage, listMessages, markAllRead, type CoachMessage } from "@/lib/repo/coach";
import { buildSnapshot } from "@/lib/coach/snapshot";
import { buildExtras } from "@/lib/coach/engine";
import { coachReply, memoryCommand } from "@/lib/coach/chat";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer, req }) => {
  const before = new URL(req.url).searchParams.get("before") ?? undefined;
  const db = getDb();
  const messages = await listMessages(db, viewer.userId, 60, before);
  await markAllRead(db, viewer.userId);
  return json({ messages });
});

// clientRequestId (optional, backward compatible): one id per logical message, so a repeated request
// (retry, replay, double submit) never stores the message — or generates the reply — twice.
const schema = z.object({ message: z.string().trim().min(1).max(800), clientRequestId: z.string().trim().regex(/^[\w-]{8,64}$/).optional() });

export const POST = withViewer(async ({ viewer, req }) => {
  const { message, clientRequestId: rid } = await readJson(req, schema);
  const db = getDb();
  const history = await listMessages(db, viewer.userId, 12);
  const userMsg = await addMessage(db, viewer.userId, { role: "user", kind: "chat", body: message, dedupeKey: rid ? `chat:${rid}` : null });
  if (rid && !userMsg) {
    // The same logical message again: return what exists; never generate a second reply. The unique index
    // on (user_id, dedupe_key) makes this atomic even when both requests run at the same moment.
    const { results } = await db
      .prepare(`SELECT * FROM coach_messages WHERE user_id = ? AND dedupe_key IN (?, ?) ORDER BY created_at, rowid`)
      .bind(viewer.userId, `chat:${rid}`, `chat-reply:${rid}`)
      .all<CoachMessage>();
    const rows = results ?? [];
    return json({ messages: rows, duplicateRequest: true, pending: !rows.some((r) => r.role === "coach") });
  }
  const replyKey = rid ? `chat-reply:${rid}` : null;

  const remember = memoryCommand(message);
  if (remember) {
    await addMemory(db, viewer.userId, "note", remember, "user");
    const reply = await addMessage(db, viewer.userId, {
      role: "coach",
      kind: "chat",
      body: viewer.locale === "he" ? `רשמתי לעצמי: "${remember}". אקח את זה בחשבון בהמלצות הבאות. אפשר לראות ולמחוק את מה שאני זוכר בהגדרות.` : `Noted: "${remember}". I'll take it into account. You can review or delete what I remember in Settings.`,
      data: { mode: "memory" },
      dedupeKey: replyKey, read: true,
    });
    return json({ messages: [userMsg, reply].filter(Boolean) });
  }

  const s = await buildSnapshot(db, { userId: viewer.userId, locale: viewer.locale, tz: viewer.tz, name: viewer.displayName, profile: viewer.profile });
  const x = await buildExtras(db, s);
  const res = await coachReply(getAi(), s, x, history, message);
  const reply = await addMessage(db, viewer.userId, { role: "coach", kind: "chat", body: res.text, data: { mode: res.mode, model: res.model }, dedupeKey: replyKey, read: true });
  return json({ messages: [userMsg, reply].filter(Boolean), mode: res.mode });
});
