// One password policy shared by the signup form and the signup API, so the
// browser and the server can never disagree about what "8 characters" means.
import { z } from "zod";

export const PASSWORD_MIN_CHARS = 8;
export const PASSWORD_MAX_CHARS = 200;

/** Characters as the user sees them (code points), never trimmed or normalised. */
export function passwordLength(password: string): number {
  return Array.from(password).length;
}

export type PasswordProblem = "PASSWORD_TOO_SHORT" | "PASSWORD_TOO_LONG";

export function passwordProblem(password: string): PasswordProblem | null {
  const n = passwordLength(password);
  if (n < PASSWORD_MIN_CHARS) return "PASSWORD_TOO_SHORT";
  if (n > PASSWORD_MAX_CHARS) return "PASSWORD_TOO_LONG";
  return null;
}

export const signupSchema = z.object({
  email: z.string().trim().email({ message: "INVALID_EMAIL" }),
  password: z.string().superRefine((pw, ctx) => {
    const p = passwordProblem(pw);
    if (p) ctx.addIssue({ code: z.ZodIssueCode.custom, message: p });
  }),
});

export type SignupErrorCode = "INVALID_EMAIL" | PasswordProblem | "EMAIL_TAKEN" | "SERVER_NOT_CONFIGURED" | "SIGNUP_FAILED";

/**
 * Hebrew message for a failed signup. Only a real length problem mentions the
 * length rule; server faults (503 / 1102 / non-JSON) say so instead.
 */
export function signupErrorMessage(status: number, code: string | undefined): string {
  switch (code) {
    case "PASSWORD_TOO_SHORT":
      return `הסיסמה קצרה מדי. נדרשים לפחות ${PASSWORD_MIN_CHARS} תווים.`;
    case "PASSWORD_TOO_LONG":
      return `הסיסמה ארוכה מדי (עד ${PASSWORD_MAX_CHARS} תווים).`;
    case "INVALID_EMAIL":
      return "כתובת המייל לא תקינה.";
    case "EMAIL_TAKEN":
      return "כבר קיים חשבון עם המייל הזה. אפשר להתחבר.";
    case "SERVER_NOT_CONFIGURED":
      return "ההרשמה לא זמינה כרגע בגלל הגדרת שרת חסרה. הסיסמה שלך תקינה. נסה שוב מאוחר יותר.";
  }
  if (status >= 500) return "תקלה זמנית בשרת. הסיסמה שלך לא הייתה הבעיה. נסה שוב בעוד רגע.";
  return "ההרשמה לא הצליחה. בדוק את הפרטים ונסה שוב.";
}
