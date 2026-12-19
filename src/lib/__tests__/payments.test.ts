import { createHmac } from "node:crypto";
import { describe, expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { balanceAfterPayment, contractMoney, daysBetween, istDate, receiptLabel, summariseDues, type DueInput, type PaymentInput } from "../payments/summary";
import { paidLinkFromEvent, razorpayMode, verifyWebhookSignature } from "../razorpay";

const dues: DueInput[] = [
  { id: "d1", number: 1, amount_paise: 6000000, due_date: "2027-01-01", status: "paid" },
  { id: "d2", number: 2, amount_paise: 6000000, due_date: "2027-02-01", status: "pending" },
];
const pay = (id: string, due_id: string, amount: number, paid_at: string, reversed = false): PaymentInput => ({
  id,
  due_id,
  amount_paise: amount,
  paid_at,
  reversed_at: reversed ? "2027-03-01T00:00:00Z" : null,
  created_at: paid_at,
});

describe("summariseDues", () => {
  test("settled date and lateness use the payment that completes the due, in IST", () => {
    const s = summariseDues(dues, [pay("p1", "d1", 2000000, "2027-01-05T06:00:00Z"), pay("p2", "d1", 4000000, "2027-01-20T20:00:00Z")], "2027-01-25");
    // 20:00 UTC on 20 Jan is 21 Jan in IST.
    expect(s[0]).toMatchObject({ outstandingPaise: 0, settledOn: "2027-01-21", lateDays: 20, overdueDays: 0 });
  });

  test("reversed payments do not count; unpaid past-due dues are overdue", () => {
    const s = summariseDues(dues, [pay("p1", "d2", 6000000, "2027-02-01T06:00:00Z", true)], "2027-02-11");
    expect(s[1]).toMatchObject({ paidPaise: 0, outstandingPaise: 6000000, overdueDays: 10 });
  });

  test("not overdue on the due date itself; cancelled dues owe nothing", () => {
    const s = summariseDues([{ ...dues[1] }, { id: "d3", number: 3, amount_paise: 100, due_date: "2026-01-01", status: "cancelled" }], [], "2027-02-01");
    expect(s[0].overdueDays).toBe(0);
    expect(s[1]).toMatchObject({ outstandingPaise: 0, overdueDays: 0 });
  });

  test("contract totals", () => {
    const s = summariseDues(dues, [pay("p1", "d1", 6000000, "2027-01-01T06:00:00Z")], "2027-03-01");
    expect(contractMoney(s, 100000)).toEqual({ duesPaise: 12000000, paidPaise: 6000000, refundedPaise: 100000, outstandingPaise: 6000000, overduePaise: 6000000 });
  });
});

describe("receipts", () => {
  test("balance after a payment counts only payments up to it", () => {
    const ps = [pay("p1", "d1", 6000000, "2027-01-01T06:00:00Z"), pay("p2", "d2", 3000000, "2027-02-01T06:00:00Z"), pay("p3", "d2", 3000000, "2027-02-05T06:00:00Z", true)];
    expect(balanceAfterPayment(dues, ps, "p1")).toBe(6000000);
    expect(balanceAfterPayment(dues, ps, "p2")).toBe(3000000);
  });
  test("receipt numbers are padded", () => {
    expect(receiptLabel(7)).toBe("GS-R-00007");
    expect(receiptLabel(null)).toBe("-");
  });
  test("date helpers", () => {
    expect(istDate("2027-01-31T19:00:00Z")).toBe("2027-02-01");
    expect(daysBetween("2027-01-01", "2027-03-01")).toBe(59);
  });
});

describe("Razorpay", () => {
  const body = JSON.stringify({ event: "payment_link.paid" });
  const secret = "whsec_test";
  const sig = createHmac("sha256", secret).update(body).digest("hex");

  test("accepts only a matching signature", () => {
    expect(verifyWebhookSignature(body, sig, secret)).toBe(true);
    expect(verifyWebhookSignature(body + " ", sig, secret)).toBe(false);
    expect(verifyWebhookSignature(body, sig, "other")).toBe(false);
    expect(verifyWebhookSignature(body, null, secret)).toBe(false);
    expect(verifyWebhookSignature(body, sig, undefined)).toBe(false);
  });

  test("reads payment_link.paid events", () => {
    const e = {
      event: "payment_link.paid",
      payload: {
        payment_link: { entity: { id: "plink_1", status: "paid" } },
        payment: { entity: { id: "pay_1", amount: 6000000, created_at: 1800000000, status: "captured" } },
      },
    };
    expect(paidLinkFromEvent(e)).toEqual({ linkId: "plink_1", paymentId: "pay_1", amountPaise: 6000000, paidAt: new Date(1800000000 * 1000).toISOString() });
    expect(paidLinkFromEvent({ ...e, event: "payment.captured" })).toBeNull();
    expect(paidLinkFromEvent({ event: "payment_link.paid", payload: {} })).toBeNull();
  });

  test("mode follows the key", () => {
    vi.stubEnv("RAZORPAY_KEY_ID", "");
    expect(razorpayMode()).toBe("off");
    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_abc");
    vi.stubEnv("RAZORPAY_KEY_SECRET", "s");
    expect(razorpayMode()).toBe("test");
    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_live_abc");
    expect(razorpayMode()).toBe("live");
    vi.unstubAllEnvs();
  });
});
