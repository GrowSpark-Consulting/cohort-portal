import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card, PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/client-status";
import { formatDateIST, formatPaise } from "@/lib/format";
import { buildDashboard, type DashCustomPayment, type DashDue, type DashRefund, type DueLine } from "@/lib/dashboard";
import type { PaymentInput } from "@/lib/payments/summary";

export const metadata = { title: "Dashboard" };

type ContractRow = { id: string; client_id: string; program: string; status: string; money_back: boolean; clients: { full_name: string } | null };

function MoneyTile({ label, value, note, tone, href }: { label: string; value: string; note: string; tone?: "red"; href?: string }) {
  const body = (
    <Card className={`h-full p-5 ${href ? "transition-shadow hover:shadow-md" : ""} ${tone === "red" ? "border-red-200 bg-red-50/60" : ""}`}>
      <p className="text-sm text-stone-500">{label}</p>
      <p className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${tone === "red" ? "text-red-800" : ""}`}>{value}</p>
      <p className="mt-1 text-xs text-stone-400">{note}</p>
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function DueList({ title, lines, empty, overdue }: { title: string; lines: DueLine[]; empty: string; overdue?: boolean }) {
  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-stone-100 px-5 py-3 font-semibold">{title}</h2>
      {lines.length === 0 ? (
        <p className="px-5 py-4 text-sm text-stone-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-stone-100">
          {lines.slice(0, 12).map((l) => (
            <li key={l.dueId}>
              <Link href={`/clients/${l.clientId}?tab=payments`} className="flex items-center justify-between gap-3 px-5 py-3 text-sm hover:bg-stone-50">
                <div>
                  <p className="font-medium">{l.clientName}</p>
                  <p className="text-stone-500">
                    {l.program} · due {l.number} on {formatDateIST(l.dueDate)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-medium tabular-nums">{formatPaise(l.outstandingPaise)}</p>
                  <p className={`text-xs ${overdue ? "text-red-700" : "text-stone-500"}`}>
                    {overdue ? `${l.days} ${l.days === 1 ? "day" : "days"} overdue` : l.days === 0 ? "due today" : `in ${l.days} ${l.days === 1 ? "day" : "days"}`}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default async function DashboardPage() {
  const staff = await requireStaff();
  const db = await createClient();
  const today = todayIST();

  const [{ data: contracts }, { data: dues }, { data: payments }, { data: refunds }, awaitingDetails, unverifiedDocs, { data: agreementLinks }, { data: customPayments }] = await Promise.all([
    db.from("contracts").select("id, client_id, program, status, money_back, clients(full_name)").returns<ContractRow[]>(),
    db.from("dues").select("id, contract_id, number, amount_paise, due_date, status").returns<DashDue[]>(),
    db.from("payments").select("id, due_id, amount_paise, paid_at, reversed_at, created_at").returns<PaymentInput[]>(),
    db.from("refunds").select("contract_id, amount_paise, refunded_at").returns<DashRefund[]>(),
    db.from("clients").select("id", { count: "exact", head: true }).is("details_submitted_at", null),
    db.from("documents").select("id", { count: "exact", head: true }).is("verified_at", null),
    db.from("access_links").select("contract_id").eq("purpose", "agreement").is("revoked_at", null).gt("expires_at", new Date().toISOString()).returns<Array<{ contract_id: string }>>(),
    db.from("custom_payments").select("amount_paise, paid_at, reversed_at").returns<DashCustomPayment[]>(),
  ]);

  const d = buildDashboard({
    contracts: (contracts ?? []).map((c) => ({ id: c.id, clientId: c.client_id, clientName: c.clients?.full_name ?? "", program: c.program, status: c.status, moneyBack: c.money_back })),
    dues: dues ?? [],
    payments: payments ?? [],
    refunds: refunds ?? [],
    customPayments: customPayments ?? [],
    today,
  });

  const count = (s: string) => (contracts ?? []).filter((c) => c.status === s).length;
  const openLinks = new Set((agreementLinks ?? []).map((l) => l.contract_id));
  const sentExpired = (contracts ?? []).filter((c) => c.status === "sent" && !openLinks.has(c.id)).length;
  const monthName = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "Asia/Kolkata" }).format(new Date(`${d.month}-15T00:00:00Z`));

  const actions: Array<{ label: string; value: number; href: string; who: string; urgent?: boolean }> = [
    { label: "Awaiting approval", value: count("awaiting_approval"), href: "/approvals", who: "Pragadheesh", urgent: staff.role === "approver" },
    { label: "Approved, not sent", value: count("approved"), href: "/clients", who: "Raja", urgent: staff.role === "admin" },
    { label: "Sent, waiting for the client", value: count("sent"), href: "/clients", who: sentExpired ? `${sentExpired} with an expired link` : "Client" },
    { label: "Drafts", value: count("draft"), href: "/clients", who: "Raja" },
    { label: "Waiting for client details", value: awaitingDetails.count ?? 0, href: "/clients?status=new", who: "Client" },
    { label: "Documents to verify", value: unverifiedDocs.count ?? 0, href: "/clients", who: "Raja" },
  ];

  return (
    <>
      <PageHeader title={`Hello, ${staff.name.split(" ")[0]}`} description={`Today is ${formatDateIST(today)}. Figures are in IST.`} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MoneyTile
          label={`Collected in ${monthName}`}
          value={formatPaise(d.collectedThisMonthPaise)}
          note={`${d.paymentsThisMonth} ${d.paymentsThisMonth === 1 ? "payment" : "payments"}${d.customThisMonthPaise ? ` · ${formatPaise(d.customThisMonthPaise)} via custom links` : ""}${d.refundedThisMonthPaise ? ` · ${formatPaise(d.refundedThisMonthPaise)} refunded` : ""}`}
        />
        <MoneyTile label="Due in the next 30 days" value={formatPaise(d.dueNext30Paise)} note={`${d.dueNext30.length} ${d.dueNext30.length === 1 ? "due" : "dues"}`} />
        <MoneyTile
          label="Overdue"
          value={formatPaise(d.overduePaise)}
          note={`${d.overdue.length} ${d.overdue.length === 1 ? "due" : "dues"} · ${d.overdueClients} ${d.overdueClients === 1 ? "client" : "clients"}`}
          tone={d.overduePaise > 0 ? "red" : undefined}
          href="/clients?overdue=1"
        />
        <MoneyTile label="Fees received, money-back contracts" value={formatPaise(d.moneyBack.receivedPaise)} note="Payments less refunds, all time" />
      </div>

      <h2 className="mt-8 mb-3 text-sm font-semibold text-stone-700">Waiting for action</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {actions.map((a) => (
          <Link key={a.label} href={a.href}>
            <Card className={`flex items-center justify-between p-4 transition-shadow hover:shadow-md ${a.urgent && a.value > 0 ? "border-amber-300 bg-amber-50/60" : ""}`}>
              <div>
                <p className="text-sm font-medium text-stone-800">{a.label}</p>
                <p className="text-xs text-stone-500">{a.who}</p>
              </div>
              <span className="text-2xl font-semibold tabular-nums">{a.value}</span>
            </Card>
          </Link>
        ))}
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <DueList title="Overdue" lines={d.overdue} empty="Nothing overdue." overdue />
        <DueList title="Due in the next 30 days" lines={d.dueNext30} empty="Nothing due in the next 30 days." />
      </div>

      <Card className="mt-6 overflow-hidden">
        <div className="border-b border-stone-100 px-5 py-3">
          <h2 className="font-semibold">Money-back contracts</h2>
          <p className="text-xs text-stone-500">Fees received under contracts with the money-back commitment on. Late means paid or still unpaid more than 15 days after the due date.</p>
        </div>
        {d.moneyBack.contracts.length === 0 ? (
          <p className="px-5 py-4 text-sm text-stone-500">No accepted contracts with money-back on.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                  <th className="px-5 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 text-right font-medium">Paid</th>
                  <th className="px-3 py-2 text-right font-medium">Refunded</th>
                  <th className="px-3 py-2 text-right font-medium">Net</th>
                  <th className="px-5 py-2 font-medium">Late dues</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {d.moneyBack.contracts.map((r) => (
                  <tr key={r.contractId}>
                    <td className="px-5 py-2.5">
                      <Link href={`/clients/${r.clientId}?tab=payments`} className="font-medium hover:underline">
                        {r.clientName}
                      </Link>
                      <span className="text-stone-500"> · {r.program}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatPaise(r.paidPaise)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatPaise(r.refundedPaise)}</td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums">{formatPaise(r.netPaise)}</td>
                    <td className="px-5 py-2.5">{r.latePayments > 0 ? <Badge tone="red">{r.latePayments}</Badge> : <Badge tone="green">None</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
