import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { todayIST } from "@/lib/client-status";
import { ContractBuilder } from "../../../../contracts/contract-builder";
import { builderOptions } from "../../../../contracts/builder-data";

export const metadata = { title: "New contract" };

export default async function NewContractPage({ params }: PageProps<"/clients/[id]/contracts/new">) {
  await requireStaff("admin");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = await createClient();
  const o = await builderOptions(db, id, null);
  if (!o.client) notFound();
  const cohort = o.programs.find((p) => p.kind === "cohort");

  return (
    <>
      <PageHeader title="New contract" description={o.client.full_name} back={{ href: `/clients/${id}?tab=contracts`, label: o.client.full_name }} />
      <ContractBuilder
        clientId={id}
        contractId={null}
        businesses={o.businesses}
        programs={o.programs}
        templates={o.templates}
        approvedWarning={false}
        preview={{
          client: { fullName: o.client.full_name, address: o.client.address, email: o.client.email, phone: o.client.phone, whatsapp: o.client.whatsapp },
          company: { legalName: o.company.legal_name, address: o.company.address, email: o.company.email, phone: o.company.phone },
          today: todayIST(),
        }}
        initial={{
          businessId: o.businesses[0]?.id ?? "",
          programId: cohort?.id ?? "",
          templateId: o.templates.find((t) => t.name === "cohort")?.id ?? "",
          acceptedOffline: false,
          startDate: "",
          endDate: null,
          planType: "full",
          totalFee: "",
          monthlyFee: "",
          taxRate: "",
          moneyBack: false,
          scope: "",
          dues: [],
          instalments: 2,
        }}
      />
    </>
  );
}
