/** Money arithmetic for dues and payments. Pure, so it is unit tested. */

export type DueInput = { id: string; number: number; amount_paise: number | string; due_date: string; status: "pending" | "paid" | "cancelled" };
export type PaymentInput = {
  id: string;
  due_id: string;
  amount_paise: number | string;
  paid_at: string;
  reversed_at: string | null;
  created_at: string;
};

export type DueSummary = {
  id: string;
  number: number;
  amountPaise: number;
  dueDate: string;
  status: "pending" | "paid" | "cancelled";
  paidPaise: number;
  outstandingPaise: number;
  /** Days past the due date while still unpaid (0 when not overdue). */
  overdueDays: number;
  /** Date (IST) the due was fully paid, if it was. */
  settledOn: string | null;
  /** Days after the due date it was settled (money-back: over 15 matters). */
  lateDays: number;
};

const n = (v: number | string) => Number(v);
const DAY = 24 * 60 * 60 * 1000;

export function istDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

export const LATE_DAYS_LIMIT = 15;

export function summariseDues(dues: DueInput[], payments: PaymentInput[], today: string): DueSummary[] {
  return [...dues]
    .sort((a, b) => a.number - b.number)
    .map((d) => {
      const live = payments
        .filter((p) => p.due_id === d.id && !p.reversed_at)
        .sort((a, b) => a.paid_at.localeCompare(b.paid_at) || a.created_at.localeCompare(b.created_at));
      const amount = n(d.amount_paise);
      let running = 0;
      let settledOn: string | null = null;
      for (const p of live) {
        running += n(p.amount_paise);
        if (!settledOn && running >= amount) settledOn = istDate(p.paid_at);
      }
      const outstanding = d.status === "cancelled" ? 0 : Math.max(amount - running, 0);
      const overdue = outstanding > 0 && d.due_date < today ? daysBetween(d.due_date, today) : 0;
      return {
        id: d.id,
        number: d.number,
        amountPaise: amount,
        dueDate: d.due_date,
        status: d.status,
        paidPaise: running,
        outstandingPaise: outstanding,
        overdueDays: overdue,
        settledOn,
        lateDays: settledOn ? Math.max(daysBetween(d.due_date, settledOn), 0) : 0,
      };
    });
}

export type ContractMoney = { duesPaise: number; paidPaise: number; refundedPaise: number; outstandingPaise: number; overduePaise: number };

export function contractMoney(summaries: DueSummary[], refundedPaise: number): ContractMoney {
  const active = summaries.filter((s) => s.status !== "cancelled");
  return {
    duesPaise: active.reduce((t, s) => t + s.amountPaise, 0),
    paidPaise: summaries.reduce((t, s) => t + s.paidPaise, 0),
    refundedPaise,
    outstandingPaise: active.reduce((t, s) => t + s.outstandingPaise, 0),
    overduePaise: active.filter((s) => s.overdueDays > 0).reduce((t, s) => t + s.outstandingPaise, 0),
  };
}

/**
 * Outstanding balance on the contract just after a given payment, for its
 * receipt: all dues less unreversed payments recorded up to and including it.
 */
export function balanceAfterPayment(dues: DueInput[], payments: PaymentInput[], paymentId: string): number {
  const target = payments.find((p) => p.id === paymentId);
  if (!target) return 0;
  const key = (p: PaymentInput) => `${p.paid_at}|${p.created_at}|${p.id}`;
  const upTo = payments.filter((p) => !p.reversed_at && key(p) <= key(target));
  const owed = dues.filter((d) => d.status !== "cancelled").reduce((t, d) => t + n(d.amount_paise), 0);
  const paid = upTo.reduce((t, p) => t + n(p.amount_paise), 0);
  return Math.max(owed - paid, 0);
}

export function receiptLabel(receiptNumber: number | null): string {
  return receiptNumber === null ? "-" : `GS-R-${String(receiptNumber).padStart(5, "0")}`;
}
