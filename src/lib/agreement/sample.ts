import type { AgreementData } from "./context";

/** Example contract used to preview and check templates before publishing. */
export function sampleAgreementData(moneyBack: boolean, open = false): AgreementData {
  return {
    contract: {
      program: open ? "Monthly consulting" : "12-month cohort",
      startDate: "2027-01-01",
      endDate: open ? null : "2027-12-31",
      planType: open ? "monthly" : "instalments",
      totalFeePaise: open ? null : 12000000,
      monthlyFeePaise: open ? 2500000 : null,
      taxRate: null,
      moneyBack: open ? false : moneyBack,
      scope: "Example scope of services.",
    },
    client: { fullName: "Example Client", address: "1 Example Street, Chennai", email: "client@example.com", phone: "+91 90000 00000", whatsapp: null },
    business: { name: "Example Business", type: "proprietorship", typeOther: null, address: "1 Example Street, Chennai", gstin: null, signerRole: "Proprietor" },
    company: { legalName: "Grow Spark Consulting", address: "Chennai", email: "hello@example.com", phone: null },
    dues: open
      ? [1, 2, 3].map((n) => ({ number: n, amountPaise: 2500000, dueDate: `2027-0${n}-01` }))
      : [
          { number: 1, amountPaise: 6000000, dueDate: "2027-01-01" },
          { number: 2, amountPaise: 6000000, dueDate: "2027-02-01" },
        ],
    agreementDate: "2027-01-01",
  };
}
