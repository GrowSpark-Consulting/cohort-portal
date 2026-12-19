import { describe, expect, it } from "vitest";
import { formatDateIST, formatDateTimeIST, formatPaise, rupeesToPaise } from "@/lib/format";

describe("money", () => {
  it("formats whole paise as rupees in Indian grouping", () => {
    expect(formatPaise(12000000)).toBe("₹1,20,000");
    expect(formatPaise(12345)).toBe("₹123.45");
    expect(formatPaise(0)).toBe("₹0");
    expect(formatPaise(null)).toBe("—");
  });

  it("parses rupees into paise without floating point", () => {
    expect(rupeesToPaise("1,20,000")).toBe(12000000n);
    expect(rupeesToPaise("₹ 999.9")).toBe(99990n);
    expect(rupeesToPaise("0.01")).toBe(1n);
    expect(rupeesToPaise("10.123")).toBeNull();
    expect(rupeesToPaise("-5")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
  });
});

describe("times", () => {
  it("shows UTC timestamps in IST", () => {
    // 20:00 UTC is 01:30 the next day in IST.
    expect(formatDateTimeIST("2026-12-18T20:00:00Z")).toMatch(/19 Dec 2026.*1:30.*am IST/i);
  });

  it("shows plain dates as written", () => {
    expect(formatDateIST("2027-01-01")).toBe("1 Jan 2027");
  });
});
