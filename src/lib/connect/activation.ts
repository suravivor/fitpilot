// The short activation message the user sends to their assistant. It never
// contains the key, and it carries no integration instructions: those live on
// the public guide page it links to.
export const VAULT_ITEM_NAME = "FitPilot";
export const GUIDE_PATH = "/connect/guide";

export function activationMessage(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return [
    `חיברתי את FitPilot (אפליקציית הכושר והתזונה שלי). המפתח שמור אצלך ב-Vault בשם "${VAULT_ITEM_NAME}".`,
    `ההוראות המלאות: ${base}${GUIDE_PATH}`,
    "התחילי בקריאה אחת בלבד, get_briefing, פעלי לפי assistant_guidance שבראש התשובה, ואמרי לי בקצרה מה קיבלת. כל רישום ייעשה כהצעה שאני מאשר באפליקציה.",
  ].join("\n");
}

/** WhatsApp share link with the message only (no recipient, never the key). */
export function whatsappLink(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
