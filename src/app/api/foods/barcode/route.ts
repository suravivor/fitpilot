import { getDb } from "@/lib/cf";
import { fail, json, withViewer } from "@/lib/api";
import { lookupBarcode, productInfo } from "@/lib/repo/foods";

export const runtime = "edge";

export const GET = withViewer(async ({ viewer, req }) => {
  const code = (new URL(req.url).searchParams.get("code") ?? "").replace(/\D/g, "");
  if (code.length < 8 || code.length > 14) return fail("INVALID_BARCODE", 400);
  const food = await lookupBarcode(getDb(), viewer.userId, code);
  return food ? json({ food, product: await productInfo(getDb(), viewer.userId, food.id) }) : fail("NOT_FOUND", 404, { code });
});
