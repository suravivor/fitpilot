import { getDb, getPhotos } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { deletePhotoBytes, getPhoto } from "@/lib/repo/photos";

export const runtime = "edge";

/** Serves a meal photo to its owner only. */
export const GET = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const photo = await getPhoto(getDb(), viewer.userId, params.id);
  const bucket = getPhotos();
  if (!photo || !photo.stored || !bucket) return fail("NOT_FOUND", 404);
  const obj = await bucket.get(photo.storage_key);
  if (!obj) return fail("NOT_FOUND", 404);
  return new Response(obj.body as ReadableStream, {
    headers: {
      "content-type": photo.content_type ?? "image/jpeg",
      "cache-control": "private, max-age=86400",
      "x-content-type-options": "nosniff",
    },
  });
});

/** Deletes the image itself; the logged meal and its numbers remain. */
export const DELETE = withViewer<{ id: string }>(async ({ viewer, params }) => {
  const ok = await deletePhotoBytes(getDb(), getPhotos(), viewer.userId, params.id);
  return ok ? json({ ok: true }) : fail("NOT_FOUND", 404);
});
