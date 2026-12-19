import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { todayIST } from "@/lib/client-status";
import { contractMoney, receiptLabel, summariseDues, type ContractMoney, type DueInput, type DueSummary, type PaymentInput } from "./summary";

export type ClientPaymentsData = {
  dues: Array<DueSummary & { payUrl: string | null }>;
  money: ContractMoney;
  receipts: Array<{ id: string; label: string; paidAt: string; amountPaise: number; method: string; reversed: boolean }>;
};

/** What the client sees about one contract's money. Read with the server's own access after the link is checked. */
export async function clientPayments(contractId: string): Promise<ClientPaymentsData> {
  const db = createAdminClient();
  const { data: dues } = await db.from("dues").select("id, number, amount_paise, due_date, status").eq("contract_id", contractId).returns<DueInput[]>();
  const ids = (dues ?? []).map((d) => d.id);
  const [{ data: payments }, { data: links }, { data: refunds }] = await Promise.all([
    ids.length
      ? db.from("payments").select("id, due_id, amount_paise, paid_at, reversed_at, created_at, method, receipt_number").in("due_id", ids).returns<Array<PaymentInput & { method: string; receipt_number: number | null }>>()
      : Promise.resolve({ data: [] as Array<PaymentInput & { method: string; receipt_number: number | null }> }),
    ids.length
      ? db.from("payment_links").select("due_id, url").in("due_id", ids).eq("status", "created").returns<Array<{ due_id: string; url: string }>>()
      : Promise.resolve({ data: [] as Array<{ due_id: string; url: string }> }),
    db.from("refunds").select("amount_paise").eq("contract_id", contractId).returns<Array<{ amount_paise: number }>>(),
  ]);
  const summaries = summariseDues(dues ?? [], payments ?? [], todayIST());
  const linkFor = new Map((links ?? []).map((l) => [l.due_id, l.url]));
  return {
    dues: summaries.map((s) => ({ ...s, payUrl: s.outstandingPaise > 0 ? (linkFor.get(s.id) ?? null) : null })),
    money: contractMoney(summaries, (refunds ?? []).reduce((t, r) => t + Number(r.amount_paise), 0)),
    receipts: (payments ?? [])
      .sort((a, b) => b.paid_at.localeCompare(a.paid_at))
      .map((p) => ({ id: p.id, label: receiptLabel(p.receipt_number), paidAt: p.paid_at, amountPaise: Number(p.amount_paise), method: p.method, reversed: !!p.reversed_at })),
  };
}
