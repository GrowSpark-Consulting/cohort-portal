import { describe, expect, test } from "vitest";
import { addDays, buildDashboard, type DashContract, type DashDue } from "../dashboard";
import type { PaymentInput } from "../payments/summary";

const contracts: DashContract[] = [
  { id: "c1", clientId: "k1", clientName: "Asha", program: "12-month cohort", status: "active", moneyBack: true },
  { id: "c2", clientId: "k2", clientName: "Bala", program: "Monthly consulting", status: "accepted", moneyBack: false },
  { id: "c3", clientId: "k3", clientName: "Chitra", program: "12-month cohort", status: "sent", moneyBack: true },
  { id: "c4", clientId: "k4", clientName: "Dev", program: "12-month cohort", status: "ended_early", moneyBack: false },
];
const dues: DashDue[] = [
  { id: "d1", contract_id: "c1", number: 1, amount_paise: 6000000, due_date: "2027-01-01", status: "paid" },
  { id: "d2", contract_id: "c1", number: 2, amount_paise: 6000000, due_date: "2027-02-01", status: "pending" },
  { id: "d3", contract_id: "c2", number: 1, amount_paise: 2500000, due_date: "2027-03-05", status: "pending" },
  { id: "d4", contract_id: "c2", number: 2, amount_paise: 2500000, due_date: "2027-04-20", status: "pending" },
  { id: "d5", contract_id: "c3", number: 1, amount_paise: 9900000, due_date: "2027-01-01", status: "pending" },
  { id: "d6", contract_id: "c4", number: 1, amount_paise: 1000000, due_date: "2027-01-01", status: "pending" },
];
const p = (id: string, due_id: string, amount: number, paid_at: string, reversed = false): PaymentInput => ({ id, due_id, amount_paise: amount, paid_at, created_at: paid_at, reversed_at: reversed ? paid_at : null });
const payments = [
  p("p1", "d1", 6000000, "2027-01-20T06:00:00Z"), // 19 days late
  p("p2", "d2", 1000000, "2027-03-01T06:00:00Z"),
  p("p3", "d2", 500000, "2027-03-02T06:00:00Z", true),
  p("p4", "d6", 1000000, "2027-02-28T19:00:00Z"), // 1 March in IST
];

describe("dashboard", () => {
  const d = buildDashboard({ contracts, dues, payments, refunds: [{ contract_id: "c1", amount_paise: 200000, refunded_at: "2027-03-03T06:00:00Z" }], today: "2027-03-10" });

  test("collected this month counts unreversed payments by IST date", () => {
    expect(d.month).toBe("2027-03");
    expect(d.collectedThisMonthPaise).toBe(2000000);
    expect(d.paymentsThisMonth).toBe(2);
    expect(d.refundedThisMonthPaise).toBe(200000);
  });

  test("overdue and next 30 days only for open contracts", () => {
    expect(d.overdue.map((l) => [l.dueId, l.days, l.outstandingPaise])).toEqual([
      ["d2", 37, 5000000],
      ["d3", 5, 2500000],
    ]);
    expect(d.overduePaise).toBe(7500000);
    expect(d.overdueClients).toBe(2);
    expect(d.dueNext30).toEqual([]);
    const later = buildDashboard({ contracts, dues, payments, refunds: [], today: "2027-04-01" });
    expect(later.dueNext30.map((l) => [l.dueId, l.days])).toEqual([["d4", 19]]);
  });

  test("money-back fees: payments less refunds, with late payments counted", () => {
    expect(d.moneyBack.contracts).toEqual([
      { contractId: "c1", clientId: "k1", clientName: "Asha", program: "12-month cohort", paidPaise: 7000000, refundedPaise: 200000, netPaise: 6800000, latePayments: 2 },
    ]);
    expect(d.moneyBack.receivedPaise).toBe(6800000);
  });

  test("totals equal the sum of the payment records", () => {
    const all = buildDashboard({ contracts, dues, payments, refunds: [], today: "2027-03-31" });
    const recorded = payments.filter((x) => !x.reversed_at && x.paid_at >= "2027-02-28T18:30:00Z").reduce((t, x) => t + Number(x.amount_paise), 0);
    expect(all.collectedThisMonthPaise).toBe(recorded);
  });

  test("addDays", () => {
    expect(addDays("2027-02-20", 10)).toBe("2027-03-02");
  });
});

describe("custom payment links on the dashboard", () => {
  test("adds unreversed custom payments of this month to the collected total", () => {
    const d = buildDashboard({
      contracts: [],
      dues: [],
      payments: [],
      refunds: [{ contract_id: null, amount_paise: 50000, refunded_at: "2026-12-10T06:00:00Z" }],
      customPayments: [
        { amount_paise: 250000, paid_at: "2026-12-05T06:00:00Z", reversed_at: null },
        { amount_paise: 100000, paid_at: "2026-12-06T06:00:00Z", reversed_at: "2026-12-07T06:00:00Z" },
        { amount_paise: 70000, paid_at: "2026-11-30T06:00:00Z", reversed_at: null },
      ],
      today: "2026-12-19",
    });
    expect(d.collectedThisMonthPaise).toBe(250000);
    expect(d.customThisMonthPaise).toBe(250000);
    expect(d.paymentsThisMonth).toBe(1);
    expect(d.refundedThisMonthPaise).toBe(50000);
    expect(d.moneyBack.receivedPaise).toBe(0);
  });
});
