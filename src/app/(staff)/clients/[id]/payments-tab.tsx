import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card, EmptyState } from "@/components/ui";
import { todayIST } from "@/lib/client-status";
import { isLinkUsable } from "@/lib/links";
import { contractReference } from "@/lib/contracts/load";
import { razorpayMode } from "@/lib/razorpay";
import { contractMoney, receiptLabel, summariseDues, type DueInput, type PaymentInput } from "@/lib/payments/summary";
import { PaymentsPanel, type PanelContract } from "./payments-panel";

const MONEY_STATUSES = ["accepted", "active", "completed", "ended_early"];

type ContractRow = {
  id: string;
  program: string;
  status: string;
  plan_type: string;
  end_date: string | null;
  money_back: boolean;
  businesses: { name: string } | null;
};
type PaymentRow = PaymentInput & {
  method: string;
  reference: string | null;
  receipt_number: number | null;
  reversal_reason: string | null;
  recorded_by: string | null;
  screenshot_document_id: string | null;
};

export async function PaymentsTab({ clientId, isAdmin, names }: { clientId: string; isAdmin: boolean; names: Map<string, string> }) {
  const db = await createClient();
  const { data: contracts } = await db
    .from("contracts")
    .select("id, program, status, plan_type, end_date, money_back, businesses(name)")
    .eq("client_id", clientId)
    .in("status", MONEY_STATUSES)
    .order("created_at", { ascending: false })
    .returns<ContractRow[]>();

  if (!contracts?.length) {
    return (
      <EmptyState title="No payments yet">
        Dues and payments appear here once the client has accepted an agreement. Pending contracts are on the{" "}
        <Link href={`/clients/${clientId}?tab=contracts`} className="underline">
          Contracts tab
        </Link>
        .
      </EmptyState>
    );
  }

  const ids = contracts.map((c) => c.id);
  const [{ data: dues }, { data: refunds }, { data: pageLinks }] = await Promise.all([
    db.from("dues").select("id, contract_id, number, amount_paise, due_date, status").in("contract_id", ids).returns<Array<DueInput & { contract_id: string }>>(),
    db.from("refunds").select("id, contract_id, amount_paise, reason, reference, refunded_at, recorded_by").in("contract_id", ids).order("refunded_at").returns<
      Array<{ id: string; contract_id: string; amount_paise: number; reason: string; reference: string | null; refunded_at: string; recorded_by: string | null }>
    >(),
    db.from("access_links").select("id, contract_id, expires_at, revoked_at, last_opened_at").eq("client_id", clientId).eq("purpose", "payments").is("revoked_at", null).returns<
      Array<{ id: string; contract_id: string; expires_at: string; revoked_at: string | null; last_opened_at: string | null }>
    >(),
  ]);
  const dueIds = (dues ?? []).map((d) => d.id);
  const [{ data: payments }, { data: links }] = await Promise.all([
    dueIds.length
      ? db.from("payments").select("*").in("due_id", dueIds).order("paid_at", { ascending: false }).returns<PaymentRow[]>()
      : Promise.resolve({ data: [] as PaymentRow[] }),
    dueIds.length
      ? db.from("payment_links").select("id, due_id, url, created_at").in("due_id", dueIds).eq("status", "created").returns<Array<{ id: string; due_id: string; url: string; created_at: string }>>()
      : Promise.resolve({ data: [] as Array<{ id: string; due_id: string; url: string; created_at: string }> }),
  ]);

  const today = todayIST();
  const mode = razorpayMode();

  const panels: PanelContract[] = contracts.map((c) => {
    const cDues = (dues ?? []).filter((d) => d.contract_id === c.id);
    const cDueIds = new Set(cDues.map((d) => d.id));
    const cPayments = (payments ?? []).filter((p) => cDueIds.has(p.due_id));
    const summaries = summariseDues(cDues, cPayments, today);
    const cRefunds = (refunds ?? []).filter((r) => r.contract_id === c.id);
    const number = new Map(cDues.map((d) => [d.id, d.number]));
    const pageLink = (pageLinks ?? []).find((l) => l.contract_id === c.id && isLinkUsable(l));
    return {
      id: c.id,
      reference: contractReference(c.id),
      program: c.program,
      businessName: c.businesses?.name ?? "",
      status: c.status,
      moneyBack: c.money_back,
      openEndedMonthly: c.plan_type === "monthly" && c.end_date === null,
      closed: c.status === "completed" || c.status === "ended_early",
      money: contractMoney(summaries, cRefunds.reduce((t, r) => t + Number(r.amount_paise), 0)),
      dues: summaries.map((s) => {
        const link = (links ?? []).find((l) => l.due_id === s.id);
        return { ...s, link: link ? { id: link.id, url: link.url, createdAt: link.created_at } : null };
      }),
      payments: cPayments.map((p) => ({
        id: p.id,
        receipt: receiptLabel(p.receipt_number),
        dueNumber: number.get(p.due_id) ?? 0,
        amountPaise: Number(p.amount_paise),
        method: p.method,
        reference: p.reference,
        paidAt: p.paid_at,
        recordedBy: p.recorded_by ? (names.get(p.recorded_by) ?? "Staff") : p.method === "razorpay" ? "Razorpay" : "-",
        screenshotId: p.screenshot_document_id,
        reversed: p.reversed_at ? { at: p.reversed_at, reason: p.reversal_reason ?? "" } : null,
      })),
      refunds: cRefunds.map((r) => ({
        id: r.id,
        amountPaise: Number(r.amount_paise),
        reason: r.reason,
        reference: r.reference,
        refundedAt: r.refunded_at,
        recordedBy: r.recorded_by ? (names.get(r.recorded_by) ?? "Staff") : "-",
      })),
      pageLink: pageLink ? { expiresAt: pageLink.expires_at, lastOpenedAt: pageLink.last_opened_at } : null,
    };
  });

  return (
    <div className="space-y-6">
      {mode !== "live" && (
        <Card className="px-5 py-3 text-sm">
          {mode === "off" ? (
            <span className="text-amber-800">Razorpay is not set up yet, so payment links cannot be created. Manual payments still work.</span>
          ) : (
            <span className="text-stone-600">
              <Badge tone="amber">Test mode</Badge> Razorpay test keys are in use: links take test payments only.
            </span>
          )}
        </Card>
      )}
      {panels.map((p) => (
        <PaymentsPanel key={p.id} clientId={clientId} contract={p} canEdit={isAdmin} razorpayReady={mode !== "off"} today={today} />
      ))}
    </div>
  );
}
