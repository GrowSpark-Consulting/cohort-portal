import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  applyConditions,
  blocksToText,
  checkTemplate,
  findMoneyBackLeaks,
  renderAgreement,
  unfilledPlaceholders,
} from "@/lib/agreement/render";
import { buildRenderInput, type AgreementData } from "@/lib/agreement/context";
import { pdfSafe, renderAgreementPdf } from "@/lib/agreement/pdf";
import { readFileSync } from "node:fs";

// The starter templates shipped in the migration.
const migration = readFileSync(new URL("../../../supabase/migrations/20261220000000_contracts_flow.sql", import.meta.url), "utf8");
const templates = [...migration.matchAll(/\('(cohort|consulting)', 1, \$tpl\$([\s\S]*?)\$tpl\$\)/g)].map((m) => ({ name: m[1], body: m[2] }));

const data = (over: Partial<AgreementData["contract"]> = {}): AgreementData => ({
  contract: {
    program: "12-month cohort",
    startDate: "2027-01-01",
    endDate: "2027-12-31",
    planType: "instalments",
    totalFeePaise: 12000000,
    monthlyFeePaise: null,
    taxRate: null,
    moneyBack: false,
    scope: "Monthly reviews and quarterly planning.",
    ...over,
  },
  client: { fullName: "Asha Kumar", address: "12 Gandhi Road", email: "asha@example.com", phone: "+91 98765 43210", whatsapp: null },
  business: { name: "Spark Foods", type: "proprietorship", typeOther: null, address: "12 Gandhi Road", gstin: null, signerRole: "Proprietor" },
  company: { legalName: "Grow Spark Consulting", address: "Chennai", email: "hello@example.com", phone: null },
  dues: [
    { number: 1, amountPaise: 6000000, dueDate: "2027-01-01" },
    { number: 2, amountPaise: 6000000, dueDate: "2027-02-01" },
  ],
  agreementDate: "2026-12-20",
});

describe("template conditions", () => {
  it("keep or drop blocks, inline and nested", () => {
    const t = "A[[if money_back]] B[[if tax]] C[[/if]][[/if]][[if not money_back]] D[[/if]].";
    expect(applyConditions(t, { money_back: true, tax: true })).toBe("A B C.");
    expect(applyConditions(t, { money_back: true, tax: false })).toBe("A B.");
    expect(applyConditions(t, { money_back: false, tax: true })).toBe("A D.");
  });

  it("report unknown markers and unclosed blocks", () => {
    expect(checkTemplate("{{dues_table}} {{client_nme}}").map((i) => i.message)).toEqual(["Unknown placeholder {{client_nme}}."]);
    expect(checkTemplate("{{dues_table}} [[if moneyback]]x[[/if]]")[0].message).toMatch(/Unknown condition/);
    expect(checkTemplate("{{dues_table}} [[if money_back]]x").some((i) => /not closed/.test(i.message))).toBe(true);
    expect(checkTemplate("no table").some((i) => /dues_table/.test(i.message))).toBe(true);
  });
});

describe("rendering", () => {
  it("builds headings, paragraphs, bullets, bold text and the dues table", () => {
    const blocks = renderAgreement("# Title\n\nHello **{{client_name}}**,\nwelcome.\n\n- one\n- two\n\n{{dues_table}}", buildRenderInput(data()).input);
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "paragraph", "bullets", "dues_table"]);
    expect(blocks[1]).toEqual({ kind: "paragraph", runs: [{ text: "Hello ", bold: false }, { text: "Asha Kumar", bold: true }, { text: ", welcome.", bold: false }] });
  });

  it("fills the contract's own duration and dues", () => {
    const { input, dueLines } = buildRenderInput(data());
    expect(input.values.duration).toBe("12 months");
    expect(input.values.total_fee).toBe("₹1,20,000");
    expect(input.values.tax).toBe("Not applicable");
    expect(dueLines).toEqual([
      { number: 1, dueDate: "1 Jan 2027", amount: "₹60,000" },
      { number: 2, dueDate: "1 Feb 2027", amount: "₹60,000" },
    ]);
    const monthly = buildRenderInput(data({ planType: "monthly", endDate: null, totalFeePaise: null, monthlyFeePaise: 2500000 })).input;
    expect(monthly.values.duration).toMatch(/Month to month/);
    expect(monthly.values.monthly_fee).toBe("₹25,000 per month");
    expect(monthly.flags.open_ended).toBe(true);
  });
});

describe("money-back switch", () => {
  it("finds leftover money-back wording", () => {
    expect(findMoneyBackLeaks("No money-back commitment applies to this agreement.")).toEqual([]);
    expect(findMoneyBackLeaks("Clause 7: eligible for the money back promise")).toHaveLength(1);
    expect(findMoneyBackLeaks("a full refund if unhappy")).toHaveLength(1);
  });

  for (const t of templates) {
    it(`${t.name} template: no money-back promise anywhere when the switch is off`, () => {
      expect(checkTemplate(t.body)).toEqual([]);
      const off = blocksToText(renderAgreement(t.body, buildRenderInput(data({ moneyBack: false })).input));
      expect(findMoneyBackLeaks(off)).toEqual([]);
      expect(unfilledPlaceholders(off)).toEqual([]);
    });
  }

  it("cohort template: every listed place changes with the switch", () => {
    const t = templates.find((x) => x.name === "cohort")!.body;
    const on = blocksToText(renderAgreement(t, buildRenderInput(data({ moneyBack: true })).input));
    const off = blocksToText(renderAgreement(t, buildRenderInput(data({ moneyBack: false })).input));
    expect(off).toContain("No money-back commitment applies to this agreement.");
    expect(on).not.toContain("No money-back commitment applies to this agreement.");
    for (const place of ["Section 5.4, second paragraph", "all of Section 6", "last bullet of Section 7.1", "refers to Section 6", "point 3 of Section 11.1", "money-back words of that paragraph", "and the money-back conditions"]) {
      expect(on).toContain(place);
      expect(off).not.toContain(place);
    }
  });
});

describe("PDF", () => {
  it("replaces characters standard PDF fonts cannot show", () => {
    expect(pdfSafe("₹1,20,000 — fine")).toBe("Rs. 1,20,000 — fine");
    expect(pdfSafe("தமிழ்")).toBe("?????");
  });

  it("produces a review copy and a signed copy with an acceptance page", async () => {
    const t = templates.find((x) => x.name === "cohort")!.body;
    const { input, dueLines } = buildRenderInput(data());
    const blocks = renderAgreement(t, input);
    const review = await renderAgreementPdf({ title: "Agreement", reference: "GS-1", blocks, dueLines, duesTotal: "₹1,20,000" });
    expect(Buffer.from(review.slice(0, 5)).toString()).toBe("%PDF-");
    const signed = await renderAgreementPdf({
      title: "Agreement", reference: "GS-1", blocks, dueLines, duesTotal: "₹1,20,000",
      acceptance: {
        typedName: "Asha Kumar", signerRole: "Proprietor", statements: ["I agree"], otpVerifiedAt: "x", acceptedAt: "y",
        ip: "1.2.3.4", userAgent: "Safari", templateLabel: "cohort v1", approvedBy: "Approver", approvedAt: "z", termsHash: "a".repeat(64),
      },
    });
    expect(signed.length).toBeGreaterThan(review.length);
  });
});
