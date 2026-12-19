import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card, PageHeader } from "@/components/ui";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const staff = await requireStaff();
  const db = await createClient();

  const [clients, awaitingDetails, unverifiedDocs, awaitingApproval] = await Promise.all([
    db.from("clients").select("id", { count: "exact", head: true }),
    db.from("clients").select("id", { count: "exact", head: true }).is("details_submitted_at", null),
    db.from("documents").select("id", { count: "exact", head: true }).is("verified_at", null),
    db.from("contracts").select("id", { count: "exact", head: true }).eq("status", "awaiting_approval"),
  ]);

  const tiles: Array<{ label: string; value: number; href: string; note: string }> = [
    { label: "Clients", value: clients.count ?? 0, href: "/clients", note: "All records" },
    { label: "Waiting for client details", value: awaitingDetails.count ?? 0, href: "/clients?status=new", note: "Details link not yet submitted" },
    { label: "Documents to verify", value: unverifiedDocs.count ?? 0, href: "/clients", note: "Uploaded, not yet checked" },
    { label: "Contracts awaiting approval", value: awaitingApproval.count ?? 0, href: "/approvals", note: "Pragadheesh's queue" },
  ];

  return (
    <>
      <PageHeader title={`Hello, ${staff.name.split(" ")[0]}`} description="What needs attention today." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href}>
            <Card className="h-full p-5 transition-shadow hover:shadow-md">
              <p className="text-sm text-stone-500">{t.label}</p>
              <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">{t.value}</p>
              <p className="mt-1 text-xs text-stone-400">{t.note}</p>
            </Card>
          </Link>
        ))}
      </div>
      <Card className="mt-6 p-5 text-sm text-stone-600">
        Money figures (collected this month, due in 30 days, overdue, and fees under money-back contracts) appear here once
        payments are built in step 3.
      </Card>
    </>
  );
}
