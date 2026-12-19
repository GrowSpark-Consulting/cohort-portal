import { describe, expect, it } from "vitest";
import { isLinkUsable, linkExpiry, whatsappMessage } from "@/lib/links";

describe("client links", () => {
  it("expire after 14 days", () => {
    const from = new Date("2026-12-19T00:00:00Z");
    expect(linkExpiry(from).toISOString()).toBe("2027-01-02T00:00:00.000Z");
  });

  it("stop working when expired or cancelled", () => {
    const now = new Date("2026-12-19T00:00:00Z");
    expect(isLinkUsable({ expires_at: "2026-12-20T00:00:00Z", revoked_at: null }, now)).toBe(true);
    expect(isLinkUsable({ expires_at: "2026-12-18T00:00:00Z", revoked_at: null }, now)).toBe(false);
    expect(isLinkUsable({ expires_at: "2026-12-20T00:00:00Z", revoked_at: "2026-12-18T00:00:00Z" }, now)).toBe(false);
  });

  it("build a personal WhatsApp message", () => {
    const m = whatsappMessage({ clientName: "Asha Kumar", url: "https://x/d/abc", purpose: "details", expiresOn: "2 Jan 2027" });
    expect(m).toMatch(/^Hi Asha,/);
    expect(m).toContain("https://x/d/abc");
    expect(m).toContain("2 Jan 2027");
  });
});
