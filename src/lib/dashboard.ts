/**
 * Dashboard money figures, worked out from the same rows as the Payments tab
 * (summariseDues), so the totals always match the payment records. Pure, so
 * it is unit tested.
 */
import { daysBetween, istDate, LATE_DAYS_LIMIT, summariseDues, type DueInput, type PaymentInput } from "./payments/summary";

export type DashContract = { id: string; clientId: string; clientName: string; program: string; status: string; moneyBack: boolean };
export type DashDue = DueInput & { contract_id: string };
/** contract_id is null for a refund on a custom payment. */
export type DashRefund = { contract_id: string | null; amount_paise: number | string; refunded_at: string };
/** A payment made through a custom payment link (outside any contract). */
export type DashCustomPayment = { amount_paise: number | string; paid_at: string; reversed_at: string | null };

export type DueLine = { dueId: string; contractId: string; clientId: string; clientName: string; program: string; number: number; dueDate: string; outstandingPaise: number; days: number };

export type Dashboard = {
  month: string;
  collectedThisMonthPaise: number;
  paymentsThisMonth: number;
  /** Part of collectedThisMonthPaise that came through custom payment links. */
  customThisMonthPaise: number;
  refundedThisMonthPaise: number;
  dueNext30Paise: number;
  dueNext30: DueLine[];
  overduePaise: number;
  overdue: DueLine[];
  overdueClients: number;
  moneyBack: {
    receivedPaise: number;
    contracts: Array<{ contractId: string; clientId: string; clientName: string; program: string; paidPaise: number; refundedPaise: number; netPaise: number; latePayments: number }>;
  };
};

const OPEN = new Set(["accepted", "active"]);
const MONEY = new Set(["accepted", "active", "completed", "ended_early"]);

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function buildDashboard(input: {
  contracts: DashContract[];
  dues: DashDue[];
  payments: PaymentInput[];
  refunds: DashRefund[];
  customPayments?: DashCustomPayment[];
  today: string;
}): Dashboard {
  const { today } = input;
  const month = today.slice(0, 7);
  const horizon = addDays(today, 30);
  const contracts = input.contracts.filter((c) => MONEY.has(c.status));
  const dueIds = new Set(input.dues.filter((d) => contracts.some((c) => c.id === d.contract_id)).map((d) => d.id));
  const payments = input.payments.filter((p) => dueIds.has(p.due_id));

  const live = payments.filter((p) => !p.reversed_at);
  const thisMonth = live.filter((p) => istDate(p.paid_at).slice(0, 7) === month);
  const customThisMonth = (input.customPayments ?? []).filter((p) => !p.reversed_at && istDate(p.paid_at).slice(0, 7) === month);
  const customThisMonthPaise = customThisMonth.reduce((t, p) => t + Number(p.amount_paise), 0);
  const refundsThisMonth = input.refunds.filter((r) => istDate(r.refunded_at).slice(0, 7) === month);

  const dueNext30: DueLine[] = [];
  const overdue: DueLine[] = [];
  const moneyBackRows: Dashboard["moneyBack"]["contracts"] = [];

  for (const c of contracts) {
    const cDues = input.dues.filter((d) => d.contract_id === c.id);
    const cPayments = payments.filter((p) => cDues.some((d) => d.id === p.due_id));
    const summaries = summariseDues(cDues, cPayments, today);
    const line = (s: (typeof summaries)[number], days: number): DueLine => ({
      dueId: s.id,
      contractId: c.id,
      clientId: c.clientId,
      clientName: c.clientName,
      program: c.program,
      number: s.number,
      dueDate: s.dueDate,
      outstandingPaise: s.outstandingPaise,
      days,
    });
    if (OPEN.has(c.status)) {
      for (const s of summaries) {
        if (s.outstandingPaise <= 0) continue;
        if (s.overdueDays > 0) overdue.push(line(s, s.overdueDays));
        else if (s.dueDate <= horizon) dueNext30.push(line(s, daysBetween(today, s.dueDate)));
      }
    }
    if (c.moneyBack) {
      const paid = summaries.reduce((t, s) => t + s.paidPaise, 0);
      const refunded = input.refunds.filter((r) => r.contract_id === c.id).reduce((t, r) => t + Number(r.amount_paise), 0);
      const late = summaries.filter((s) => s.lateDays > LATE_DAYS_LIMIT || s.overdueDays > LATE_DAYS_LIMIT).length;
      moneyBackRows.push({ contractId: c.id, clientId: c.clientId, clientName: c.clientName, program: c.program, paidPaise: paid, refundedPaise: refunded, netPaise: paid - refunded, latePayments: late });
    }
  }

  overdue.sort((a, b) => b.days - a.days || a.clientName.localeCompare(b.clientName));
  dueNext30.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.clientName.localeCompare(b.clientName));
  moneyBackRows.sort((a, b) => a.clientName.localeCompare(b.clientName));

  return {
    month,
    collectedThisMonthPaise: thisMonth.reduce((t, p) => t + Number(p.amount_paise), 0) + customThisMonthPaise,
    paymentsThisMonth: thisMonth.length + customThisMonth.length,
    customThisMonthPaise,
    refundedThisMonthPaise: refundsThisMonth.reduce((t, r) => t + Number(r.amount_paise), 0),
    dueNext30Paise: dueNext30.reduce((t, d) => t + d.outstandingPaise, 0),
    dueNext30,
    overduePaise: overdue.reduce((t, d) => t + d.outstandingPaise, 0),
    overdue,
    overdueClients: new Set(overdue.map((d) => d.clientId)).size,
    moneyBack: { receivedPaise: moneyBackRows.reduce((t, r) => t + r.netPaise, 0), contracts: moneyBackRows },
  };
}
