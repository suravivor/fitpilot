import { describe, expect, it } from "vitest";
import { PASSWORD_MIN_CHARS, passwordLength, passwordProblem, signupErrorMessage, signupSchema } from "@/lib/password-policy";

// Regression: an 8-character password (one English letter + 7 digits) was
// shown "shorter than 8 characters" because the form printed the length hint
// for every failure, including 503 SERVER_NOT_CONFIGURED and 5xx/1102 pages.
describe("signup password policy — exactly 8 characters", () => {
  const EIGHT = "a1234567";

  it("counts the reported case as 8 characters and accepts it", () => {
    expect(passwordLength(EIGHT)).toBe(8);
    expect(passwordProblem(EIGHT)).toBeNull();
    expect(signupSchema.safeParse({ email: "user@example.com", password: EIGHT }).success).toBe(true);
  });

  it("accepts other exact-8 shapes", () => {
    for (const pw of ["A1234567", "1234567a", "abcdefgh", "12345678", "ab cd ef", "סיסמה12!"]) {
      expect(passwordLength(pw)).toBe(8);
      expect(passwordProblem(pw)).toBeNull();
    }
  });

  it("still rejects 7 characters (requirement not weakened)", () => {
    expect(passwordProblem("a123456")).toBe("PASSWORD_TOO_SHORT");
    const r = signupSchema.safeParse({ email: "user@example.com", password: "a123456" });
    expect(r.success).toBe(false);
    expect(r.success ? "" : r.error.issues[0].message).toBe("PASSWORD_TOO_SHORT");
  });

  it("does not trim: spaces cannot pad a short password past the limit only to disappear", () => {
    expect(passwordLength(" a12345 ")).toBe(8); // kept exactly as typed
    expect(signupSchema.safeParse({ email: "u@e.com", password: " a12345 " }).success).toBe(true);
    const parsed = signupSchema.parse({ email: "u@e.com", password: " a12345 " });
    expect(parsed.password).toBe(" a12345 ");
  });

  it("counts characters, not UTF-16 units (4 emoji are 4 characters, not 8)", () => {
    expect(passwordProblem("😀😀😀😀")).toBe("PASSWORD_TOO_SHORT");
    expect(passwordProblem("😀😀😀😀😀😀😀😀")).toBeNull();
  });

  it("rejects over-long passwords and invalid email with their own codes", () => {
    expect(passwordProblem("x".repeat(201))).toBe("PASSWORD_TOO_LONG");
    const r = signupSchema.safeParse({ email: "not-an-email", password: EIGHT });
    expect(r.success ? "" : r.error.issues[0].message).toBe("INVALID_EMAIL");
  });

  it("accepts an email with surrounding spaces from mobile autofill", () => {
    expect(signupSchema.parse({ email: " user@example.com ", password: EIGHT }).email).toBe("user@example.com");
  });
});

describe("signup error messages", () => {
  const LENGTH_HINT = /8 תווים/;

  it("only a real length problem mentions the 8-character rule", () => {
    expect(signupErrorMessage(400, "PASSWORD_TOO_SHORT")).toMatch(LENGTH_HINT);
  });

  it("server faults never blame the password length", () => {
    for (const [status, code] of [[503, "SERVER_NOT_CONFIGURED"], [503, undefined], [500, undefined], [500, "SIGNUP_FAILED"], [400, "INVALID_EMAIL"], [409, "EMAIL_TAKEN"]] as const) {
      expect(signupErrorMessage(status, code)).not.toMatch(LENGTH_HINT);
    }
  });

  it("uses the shared minimum", () => {
    expect(PASSWORD_MIN_CHARS).toBe(8);
  });
});
