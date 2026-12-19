import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDateIST } from "@/lib/format";
import {
  recordStatus,
  RECORD_STATUS_LABELS,
  RECORD_STATUS_TONES,
  todayIST,
  type RecordStatus,
} from "@/lib/client-status";
import type { ContractStatus } from "@/lib/records";

export const metadata = { title: "Clients" };

type Row = {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  details_submitted_at: string | null;
  created_at: string;
  businesses: Array<{ name: string }>;
  contracts: Array<{ id: string; status: ContractStatus; program: string; created_at: string }>;
};

export default async function ClientsPage({ searchParams }: PageProps<"/clients">) {
  const staff = await requireStaff();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const status = typeof sp.status === "string" ? sp.status : "";
  const program = typeof sp.program === "string" ? sp.program : "";
  const overdueOnly = sp.overdue === "1";

  const db = await createClient();
  const [{ data: clients }, { data: overdueDues }] = await Promise.all([
    db
      .from("clients")
      .select("id, full_name, phone, email, details_submitted_at, created_at, businesses(name), contracts(id, status, program, created_at)")
      .order("full_name")
      .returns<Row[]>(),
    db.from("dues").select("contract_id").eq("status", "pending").lt("due_date", todayIST()),
  ]);

  const overdueContracts = new Set((overdueDues ?? []).map((d) => d.contract_id as string));
  const programs = [...new Set((clients ?? []).flatMap((c) => c.contracts.map((k) => k.program)))].sort();

  // The client list is small (tens of records), so search and filters run here.
  const needle = q.toLowerCase();
  const rows = (clients ?? [])
    .map((c) => ({
      ...c,
      status: recordStatus(c),
      // Same rule as the dashboard: unpaid past-due dues on accepted or active contracts.
      overdue: c.contracts.some((k) => overdueContracts.has(k.id) && (k.status === "accepted" || k.status === "active")),
    }))
    .filter((c) => {
      if (needle) {
        const hay = [c.full_name, c.email, c.phone, ...c.businesses.map((b) => b.name)].join(" ").toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      if (status && c.status !== status) return false;
      if (program && !c.contracts.some((k) => k.program === program)) return false;
      if (overdueOnly && !c.overdue) return false;
      return true;
    });

  const filtered = Boolean(q || status || program || overdueOnly);

  return (
    <>
      <PageHeader
        title="Clients"
        description={`${clients?.length ?? 0} client${clients?.length === 1 ? "" : "s"}`}
        actions={staff.role === "admin" && <ButtonLink href="/clients/new">Add client</ButtonLink>}
      />

      <form className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center" role="search">
        <input
          name="q"
          defaultValue={q}
          placeholder="Search name, business, phone or email"
          className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm shadow-sm sm:w-72"
        />
        <select name="status" defaultValue={status} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm shadow-sm">
          <option value="">All statuses</option>
          {(Object.keys(RECORD_STATUS_LABELS) as RecordStatus[]).map((s) => (
            <option key={s} value={s}>
              {RECORD_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <select name="program" defaultValue={program} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm shadow-sm">
          <option value="">All programs</option>
          {programs.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 px-1 text-sm text-stone-700">
          <input type="checkbox" name="overdue" value="1" defaultChecked={overdueOnly} className="size-4 accent-brand-700" />
          Overdue only
        </label>
        <div className="flex gap-2">
          <button className="rounded-lg bg-stone-900 px-3 py-2 text-sm font-medium text-white">Filter</button>
          {filtered && (
            <Link href="/clients" className="rounded-lg px-3 py-2 text-sm text-stone-600 hover:bg-stone-100">
              Clear
            </Link>
          )}
        </div>
      </form>

      {rows.length === 0 ? (
        <EmptyState title={filtered ? "No clients match" : "No clients yet"}>
          {filtered ? "Try a different search or filter." : staff.role === "admin" && "Add your first client to send them a details link."}
        </EmptyState>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-stone-100">
            {rows.map((c) => (
              <li key={c.id}>
                <Link href={`/clients/${c.id}`} className="flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-stone-50 sm:px-5">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-stone-900">{c.full_name}</p>
                    <p className="truncate text-sm text-stone-500">
                      {c.businesses.map((b) => b.name).join(", ") || "No business yet"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {c.overdue && <Badge tone="red">Overdue</Badge>}
                    <Badge tone={RECORD_STATUS_TONES[c.status]}>{RECORD_STATUS_LABELS[c.status]}</Badge>
                    <span className="hidden w-24 text-right text-xs text-stone-400 sm:inline">{formatDateIST(c.created_at)}</span>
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
