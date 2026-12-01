export { savePushSub, deletePushSub } from "./coach";
import { updateSettings } from "../db";

export async function updateSettingsSafe(db: D1Database, userId: string, fields: Record<string, number | string | null>) {
  await updateSettings(db, userId, fields as Parameters<typeof updateSettings>[2]);
}
