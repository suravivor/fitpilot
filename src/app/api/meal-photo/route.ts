import { getAi, getDb, getPhotos } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { countRecentPhotos, createPhoto, saveAnalysis } from "@/lib/repo/photos";
import { getCorrections, matchCandidates } from "@/lib/repo/foods";
import { analyze, detectFromPhoto } from "@/lib/food/analyze";
import { portionFrom, scaleDetected } from "@/lib/food/portion";

export const runtime = "edge";

// The client sends ~100–350 KB (1024px JPEG). The cap protects the 10 ms CPU budget
// (base64 encoding for the model) from oversized uploads by old clients or scripts.
const MAX_BYTES = 1.5 * 1024 * 1024;
const DAILY_LIMIT = 60; // protects the AI budget against loops/abuse

/**
 * Photo → items + grams (AI) → database match → deterministic macros.
 * Nothing is logged here; the client shows the confirmation screen and
 * calls /api/meal-photo/confirm.
 */
export const POST = withViewer(async ({ viewer, req }) => {
  const form = await req.formData().catch(() => null);
  const file = form?.get("photo");
  if (!file || typeof file === "string") return fail("NO_PHOTO", 400);
  const type = (file as File).type || "image/jpeg";
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(type)) return fail("UNSUPPORTED_TYPE", 415);
  if ((file as File).size > MAX_BYTES) return fail("TOO_LARGE", 413);

  const db = getDb();
  if ((await countRecentPhotos(db, viewer.userId)) >= DAILY_LIMIT) return fail("DAILY_LIMIT", 429);

  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  const photo = await createPhoto(db, getPhotos(), viewer.userId, bytes, type);

  const detection = await detectFromPhoto(getAi(), bytes, type);
  if (!detection.parsed) {
    await saveAnalysis(db, viewer.userId, photo.id, detection.model, detection.text || detection.errors.join("\n"), null);
    // Honest failure: no guessed numbers. The client offers "describe in words" / manual entry.
    return json({ photoId: photo.id, status: "ANALYSIS_FAILED", photoStored: photo.stored === 1 });
  }
  if (!detection.parsed.isFood || detection.parsed.items.length === 0) {
    await saveAnalysis(db, viewer.userId, photo.id, detection.model, detection.text, { notFood: true });
    return json({ photoId: photo.id, status: "NOT_FOOD", photoStored: photo.stored === 1 });
  }

  // Asked before the estimate (PhotoFlow): a shared dish or a partly eaten plate counts only the eaten part.
  const { serving, portion } = portionFrom(form);
  if (portion < 1) detection.parsed.items = scaleDetected(detection.parsed.items, portion);

  const [foods, corrections] = await Promise.all([
    matchCandidates(db, viewer.userId, detection.parsed.items.flatMap((i) => [i.name_he, i.name_en ?? ""])),
    getCorrections(db, viewer.userId, detection.parsed.items.flatMap((i) => [i.name_he, i.name_en ?? ""])),
  ]);
  const analysis = analyze(detection.parsed.items, foods, corrections, viewer.locale);
  await saveAnalysis(db, viewer.userId, photo.id, detection.model, detection.text, { ...analysis, notes: detection.parsed.notes, serving, portion });

  return json({
    photoId: photo.id,
    status: "OK",
    photoStored: photo.stored === 1,
    model: detection.model,
    notes: detection.parsed.notes,
    serving,
    portion,
    analysis,
  });
});
