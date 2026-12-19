import { notFound, redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/client-status";
import { loadContract } from "@/lib/contracts/load";
import { ContractBuilder } from "../../contract-builder";
import { builderOptions } from "../../builder-data";

export const metadata = { title: "Edit contract" };

const rupees = (p: number | null) => (p === null ? "" : p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2));

export default async function EditContractPage({ params }: PageProps<"/contracts/[id]/edit">) {
  await requireStaff("admin");
  const { id } = await params;
  const db = await createClient();
  const b = await loadContract(db, id);
  if (!b) notFound();
  if (["accepted", "active", "completed", "ended_early"].includes(b.contract.status)) redirect(`/contracts/${id}`);
  const o = await builderOptions(db, b.client.id, b.contract.template_id);
  const c = b.contract;

  return (
    <>
      <PageHeader title="Edit contract" description={`${b.client.full_name} · ${c.program}`} back={{ href: `/contracts/${id}`, label: "Contract" }} />
      <ContractBuilder
        clientId={b.client.id}
        contractId={id}
        businesses={o.businesses}
        programs={o.programs}
        templates={o.templates}
        approvedWarning={c.status === "approved" || c.status === "sent"}
        preview={{
          client: { fullName: b.client.full_name, address: b.client.address, email: b.client.email, phone: b.client.phone, whatsapp: b.client.whatsapp },
          company: { legalName: o.company.legal_name, address: o.company.address, email: o.company.email, phone: o.company.phone },
          today: todayIST(),
        }}
        initial={{
          businessId: c.business_id,
          programId: c.program_id ?? "",
          templateId: c.template_id ?? "",
          acceptedOffline: c.accepted_offline,
          startDate: c.start_date ?? "",
          endDate: c.end_date,
          planType: c.plan_type,
          totalFee: rupees(c.total_fee_paise === null ? null : Number(c.total_fee_paise)),
          monthlyFee: rupees(c.monthly_fee_paise === null ? null : Number(c.monthly_fee_paise)),
          taxRate: c.tax_rate === null ? "" : String(c.tax_rate),
          moneyBack: c.money_back,
          scope: c.scope ?? "",
          dues: b.dues.map((d) => ({ amount: rupees(d.amount_paise), dueDate: d.due_date })),
          instalments: Math.min(4, Math.max(2, b.dues.length)),
        }}
      />
    </>
  );
}
