import { describe, expect, it } from "vitest";
import { addMonths, checkDues, generateDues, monthsBetween, splitEqually, taxPaise } from "@/lib/contracts/dues";
import { termsHash, type Terms } from "@/lib/contracts/terms";
import { acceptanceStatements } from "@/lib/contracts/statements";
import { findMoneyBackLeaks } from "@/lib/agreement/render";

describe("dues", () => {
  it("adds months safely", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2027-11-15", 3)).toBe("2028-02-15");
  });

  it("counts the months a term covers", () => {
    expect(monthsBetween("2027-01-01", "2027-12-31")).toBe(12);
    expect(monthsBetween("2027-01-15", "2027-07-14")).toBe(6);
    expect(monthsBetween("2027-01-01", "2027-01-01")).toBe(1);
  });

  it("splits equally with leftover paise on the first due", () => {
    expect(splitEqually(10000001, 3)).toEqual([3333335, 3333333, 3333333]);
  });

  it("creates dues for each plan", () => {
    const base = { startDate: "2027-01-01", endDate: "2027-12-31", finalAmountPaise: 12000000, monthlyFeePaise: 1000000, instalments: 3 };
    expect(generateDues({ ...base, plan: "full" })).toEqual([{ number: 1, amountPaise: 12000000, dueDate: "2027-01-01" }]);
    expect(generateDues({ ...base, plan: "instalments" }).map((d) => d.dueDate)).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"]);
    expect(generateDues({ ...base, plan: "instalments", instalments: 9 })).toHaveLength(4);
    expect(generateDues({ ...base, plan: "monthly" })).toHaveLength(12);
    expect(generateDues({ ...base, plan: "monthly", endDate: null })).toHaveLength(3);
    expect(generateDues({ ...base, plan: "custom" })).toEqual([]);
  });

  it("must add up to the final amount before submission", () => {
    const dues = [{ number: 1, amountPaise: 5000000, dueDate: "2027-01-01" }];
    expect(checkDues({ plan: "full", dues, finalAmountPaise: 5000000, startDate: "2027-01-01" })).toEqual([]);
    expect(checkDues({ plan: "full", dues, finalAmountPaise: 6000000, startDate: "2027-01-01" })).toContain("The dues must add up to the final amount.");
    expect(checkDues({ plan: "instalments", dues, finalAmountPaise: 5000000, startDate: "2027-01-01" })).toContain("Instalment plans have 2 to 4 dues.");
    // Open-ended monthly plans have no total to match.
    expect(checkDues({ plan: "monthly", dues, finalAmountPaise: null, startDate: "2027-01-01" })).toEqual([]);
  });

  it("calculates tax in whole paise", () => {
    expect(taxPaise(12000000, 18)).toBe(2160000);
    expect(taxPaise(12000000, null)).toBe(0);
    expect(taxPaise(333, 18)).toBe(60);
  });
});

describe("terms fingerprint", () => {
  const terms: Terms = {
    businessId: "b", templateId: "t", program: "12-month cohort", startDate: "2027-01-01", endDate: "2027-12-31",
    planType: "instalments", totalFeePaise: 12000000, monthlyFeePaise: null, taxRate: null, moneyBack: false, scope: "x",
    dues: [{ number: 1, amountPaise: 6000000, dueDate: "2027-01-01" }, { number: 2, amountPaise: 6000000, dueDate: "2027-02-01" }],
  };

  it("is stable regardless of key and due order", () => {
    expect(termsHash({ ...terms, dues: [...terms.dues].reverse() })).toBe(termsHash(terms));
  });

  it("changes when a fee, date, due or the money-back switch changes", () => {
    const h = termsHash(terms);
    expect(termsHash({ ...terms, totalFeePaise: 12000001 })).not.toBe(h);
    expect(termsHash({ ...terms, moneyBack: true })).not.toBe(h);
    expect(termsHash({ ...terms, templateId: "t2" })).not.toBe(h);
    expect(termsHash({ ...terms, dues: [terms.dues[0], { ...terms.dues[1], dueDate: "2027-02-02" }] })).not.toBe(h);
  });
});

describe("acceptance statements", () => {
  it("include money-back only when switched on", () => {
    expect(acceptanceStatements(true).map((s) => s.key)).toContain("money_back");
    const off = acceptanceStatements(false);
    expect(off.map((s) => s.key)).toEqual(["payment_schedule", "early_exit", "personal_data", "full_agreement"]);
    expect(findMoneyBackLeaks(off.map((s) => s.text).join(" "))).toEqual([]);
  });
});
