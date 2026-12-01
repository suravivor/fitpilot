import { describe, expect, it } from "vitest";
import { constantTimeEqual, hashPasswordWith, isLegacyBcrypt, MIN_ITERATIONS, PBKDF2_ITERATIONS, PepperMissingError, verifyPasswordWith } from "@/lib/password";
import { countQueries } from "@/lib/d1-count";
import { loginLimits } from "@/lib/ratelimit";

const PEPPER = "test-pepper-0123456789-abcdefghijklmnop";

describe("password hashing (PBKDF2-SHA256 + pepper)", () => {
  it("uses 50,000 iterations and never fewer", () => {
    expect(PBKDF2_ITERATIONS).toBe(50_000);
    expect(MIN_ITERATIONS).toBe(50_000);
  });

  it("produces the versioned format and never contains the password", async () => {
    const h = await hashPasswordWith("correct horse battery", PEPPER);
    expect(h).toMatch(/^pbkdf2_sha256\$50000\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{44}\$p1$/);
    expect(h).not.toContain("correct");
  });

  it("uses a random salt per hash", async () => {
    const a = await hashPasswordWith("same-password", PEPPER);
    const b = await hashPasswordWith("same-password", PEPPER);
    expect(a).not.toBe(b);
    expect(a.split("$")[2]).not.toBe(b.split("$")[2]);
  });

  it("verifies the right password and rejects a wrong one", async () => {
    const h = await hashPasswordWith("password123!", PEPPER);
    expect(await verifyPasswordWith("password123!", h, PEPPER)).toEqual({ ok: true });
    expect(await verifyPasswordWith("password123?", h, PEPPER)).toEqual({ ok: false, reason: "mismatch" });
    expect(await verifyPasswordWith("", h, PEPPER)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("depends on the pepper: a leaked DB plus a guessed pepper does not verify", async () => {
    const h = await hashPasswordWith("password123!", PEPPER);
    expect(await verifyPasswordWith("password123!", h, PEPPER + "x")).toEqual({ ok: false, reason: "mismatch" });
  });

  it("fails closed when the pepper is missing or short", async () => {
    await expect(hashPasswordWith("x", undefined)).rejects.toBeInstanceOf(PepperMissingError);
    await expect(hashPasswordWith("x", "short")).rejects.toBeInstanceOf(PepperMissingError);
    await expect(verifyPasswordWith("x", "pbkdf2_sha256$50000$a$b$p1", undefined)).rejects.toBeInstanceOf(PepperMissingError);
  });

  it("refuses to hash with fewer than 50,000 or more than 100,000 iterations", async () => {
    await expect(hashPasswordWith("x", PEPPER, 49_999)).rejects.toThrow();
    await expect(hashPasswordWith("x", PEPPER, 100_001)).rejects.toThrow();
  });

  it("rejects stored hashes with a weakened iteration count", async () => {
    const h = await hashPasswordWith("password123!", PEPPER);
    const weakened = h.replace("$50000$", "$1000$");
    expect(await verifyPasswordWith("password123!", weakened, PEPPER)).toEqual({ ok: false, reason: "malformed" });
  });

  it("rejects legacy bcrypt hashes without running bcrypt", async () => {
    const legacy = "$2a$10$abcdefghijklmnopqrstuuJb5Q1V8G4CpXy8oP7mA0oOq0sY1zZ2e";
    expect(isLegacyBcrypt(legacy)).toBe(true);
    expect(await verifyPasswordWith("anything", legacy, PEPPER)).toEqual({ ok: false, reason: "legacy_hash" });
  });

  it("rejects malformed and plain-text values", async () => {
    for (const bad of ["password123", "", "pbkdf2_sha256$50000$$$p1", "pbkdf2_sha256$50000$!!$!!$p1", "pbkdf2_sha256$50000$c2FsdA==$aGFzaA==$p2"]) {
      expect(await verifyPasswordWith("password123", bad, PEPPER)).toMatchObject({ ok: false });
    }
  });

  it("compares in constant time over equal-length inputs", () => {
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });
});

describe("rate-limit keys", () => {
  it("normalises the email and adds the IP when known", () => {
    expect(loginLimits(" A@B.com ", "1.2.3.4").map((l) => l.key)).toEqual(["email:a@b.com", "ip:1.2.3.4"]);
    expect(loginLimits("a@b.com", null).map((l) => l.key)).toEqual(["email:a@b.com"]);
  });
});

describe("D1 query counter", () => {
  it("counts executed statements and a batch as one", async () => {
    const executed: string[] = [];
    const stmt = (sql: string): D1PreparedStatement =>
      ({
        sql,
        bind: () => stmt(sql),
        first: async () => (executed.push(sql), null),
        all: async () => (executed.push(sql), { results: [] }),
        run: async () => (executed.push(sql), {}),
        raw: async () => (executed.push(sql), []),
      }) as unknown as D1PreparedStatement;
    const fake = {
      prepare: (sql: string) => stmt(sql),
      batch: async (s: D1PreparedStatement[]) => s.map(() => ({ results: [] })),
    } as unknown as D1Database;
    const c = countQueries(fake);
    await c.db.prepare("a").bind(1).first();
    await c.db.prepare("b").all();
    await c.db.batch([c.db.prepare("c"), c.db.prepare("d").bind(2)]);
    expect(c.count()).toBe(3);
    expect(executed).toEqual(["a", "b"]);
  });
});
