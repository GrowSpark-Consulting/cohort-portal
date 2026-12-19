import { describe, expect, it } from "vitest";
import { canSendOtp, generateOtp, hashOtp, normaliseOtp, otpUsable } from "@/lib/otp";

describe("OTP", () => {
  it("is 6 digits, stored hashed and bound to the link", () => {
    const code = generateOtp();
    expect(code).toMatch(/^\d{6}$/);
    expect(hashOtp("link-a", code)).not.toBe(hashOtp("link-b", code));
    expect(normaliseOtp(" 123 456 ")).toBe("123456");
    expect(normaliseOtp("12345")).toBeNull();
  });

  it("is valid for 10 minutes and 5 attempts", () => {
    const now = new Date("2026-12-20T10:00:00Z");
    expect(otpUsable({ attempts: 0, expires_at: "2026-12-20T10:09:59Z", verified_at: null }, now)).toBe(true);
    expect(otpUsable({ attempts: 5, expires_at: "2026-12-20T10:09:59Z", verified_at: null }, now)).toBe(false);
    expect(otpUsable({ attempts: 0, expires_at: "2026-12-20T09:59:59Z", verified_at: null }, now)).toBe(false);
    expect(otpUsable({ attempts: 0, expires_at: "2026-12-20T10:09:59Z", verified_at: "x" }, now)).toBe(false);
  });

  it("limits how often codes are sent", () => {
    const now = new Date("2026-12-20T10:00:00Z");
    expect(canSendOtp([], now)).toEqual({ ok: true });
    expect(canSendOtp(["2026-12-20T09:59:30Z"], now)).toEqual({ ok: false, waitSeconds: 30 });
    const five = ["09:50", "09:40", "09:30", "09:20", "09:10"].map((t) => `2026-12-20T${t}:00Z`);
    expect(canSendOtp(five, now).ok).toBe(false);
  });
});
