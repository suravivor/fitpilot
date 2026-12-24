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

/**
 * WhatsApp share link with the message only (never the key). With a known assistant number (digits only,
 * e.g. from the optional plain variable CONNECT_ASSISTANT_WHATSAPP) the chat opens directly; otherwise
 * WhatsApp asks which chat to send to.
 */
export function whatsappLink(message: string, phone?: string | null): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return `https://wa.me/${digits.length >= 8 && digits.length <= 15 ? digits : ""}?text=${encodeURIComponent(message)}`;
}

export const PAIR_PATH = "/api/connect/v1/pair";
/** Cloudflare can refuse a default script User-Agent (error 1010) before the request reaches FitPilot. */
export const ASSISTANT_USER_AGENT = "FitPilot-Assistant/1.0";

/**
 * The one-click message the user sends (one tap) to the assistant. It carries a ONE-TIME code (10 minutes,
 * single use) — never a key. The assistant exchanges the code itself and keeps the key in its own Vault.
 */
export function pairingMessage(baseUrl: string, code: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return [
    `חיבור FitPilot (אפליקציית הכושר והתזונה שלי). קוד חיבור חד-פעמי: ${code} (בתוקף 10 דקות).`,
    `הוראות לעוזרת: ${base}${GUIDE_PATH}#pair`,
    `שלחי POST ל-${base}${PAIR_PATH} עם {"code":"${code}","assistantName":"<השם שלך>"} ועם User-Agent: ${ASSISTANT_USER_AGENT}, שמרי את המפתח שתקבלי ב-Vault בשם "${VAULT_ITEM_NAME}" (לא בצ'אט), ואז קראי get_briefing ואמרי לי בקצרה מה קיבלת.`,
  ].join("\n");
}
