import { describe, expect, it } from "vitest";
import { generateToken, hashToken, looksLikeToken, safeEqualHex } from "@/lib/tokens";

describe("client link tokens", () => {
  it("are long, random and URL-safe", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).not.toBe(b);
    expect(looksLikeToken(a)).toBe(true);
    expect(a).toHaveLength(43); // 256 bits
  });

  it("are stored only as a SHA-256 hash", () => {
    const t = generateToken();
    const h = hashToken(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(t);
    expect(hashToken(t)).toBe(h);
    expect(safeEqualHex(h, hashToken(t))).toBe(true);
    expect(safeEqualHex(h, hashToken(generateToken()))).toBe(false);
  });

  it("rejects malformed tokens before any lookup", () => {
    expect(looksLikeToken("short")).toBe(false);
    expect(looksLikeToken("a".repeat(42) + "/")).toBe(false);
  });
});
