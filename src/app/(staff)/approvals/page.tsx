import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDateTimeIST, formatPaise } from "@/lib/format";

export const metadata = { title: "Approvals" };

type Row = {
  id: string;
  program: string;
  total_fee_paise: number | null;
  monthly_fee_paise: number | null;
  money_back: boolean;
  submitted_at: string | null;
  parent_contract_id: string | null;
  clients: { full_name: string } | null;
  businesses: { name: string } | null;
};

export default async function ApprovalsPage() {
  const staff = await requireStaff();
  const db = await createClient();
  const { data } = await db
    .from("contracts")
    .select("id, program, total_fee_paise, monthly_fee_paise, money_back, submitted_at, parent_contract_id, clients(full_name), businesses(name)")
    .eq("status", "awaiting_approval")
    .order("submitted_at")
    .returns<Row[]>();

  return (
    <>
      <PageHeader
        title="Approvals"
        description={staff.role === "approver" ? "Contracts waiting for your decision." : "Contracts waiting for Pragadheesh's decision."}
      />
      {(data ?? []).length === 0 ? (
        <EmptyState title="Nothing waiting">Submitted contracts appear here.</EmptyState>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-stone-100">
            {(data ?? []).map((c) => (
              <li key={c.id}>
                <Link href={`/contracts/${c.id}`} className="flex flex-col gap-2 px-5 py-4 hover:bg-stone-50 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-medium">
                      {c.clients?.full_name} <span className="font-normal text-stone-500">· {c.businesses?.name}</span>
                    </p>
                    <p className="text-sm text-stone-500">
                      {c.program} · {c.total_fee_paise !== null ? formatPaise(c.total_fee_paise) : `${formatPaise(c.monthly_fee_paise)} per month`} · submitted{" "}
                      {formatDateTimeIST(c.submitted_at)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {c.parent_contract_id && <Badge tone="blue">Amendment</Badge>}
                    <Badge tone={c.money_back ? "amber" : "neutral"}>Money-back {c.money_back ? "on" : "off"}</Badge>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
