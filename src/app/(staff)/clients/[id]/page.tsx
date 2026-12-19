import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge, ButtonLink, Card, CardSkeleton, cx, DefinitionList, EmptyState, PageHeader } from "@/components/ui";
import { formatDateIST, formatDateTimeIST, formatPaise } from "@/lib/format";
import { describeActivity } from "@/lib/activity";
import { isLinkUsable } from "@/lib/links";
import { recordStatus, RECORD_STATUS_LABELS, RECORD_STATUS_TONES } from "@/lib/client-status";
import {
  BUSINESS_TYPES,
  type AccessLinkRow,
  type ActivityRow,
  type BusinessRow,
  type ClientRow,
  type ContractStatus,
  type DocumentRow,
} from "@/lib/records";
import { OwnerForm } from "./owner-form";
import { BusinessForm } from "./business-form";
import { DetailsLinkCard } from "./details-link-card";
import { DocumentsPanel } from "./documents-panel";
import { PaymentsTab } from "./payments-tab";

const TABS = [
  ["owner", "Owner"],
  ["business", "Business"],
  ["documents", "Documents"],
  ["contracts", "Contracts"],
  ["payments", "Payments"],
  ["activity", "Activity"],
] as const;
type Tab = (typeof TABS)[number][0];

export default async function ClientProfilePage({ params, searchParams }: PageProps<"/clients/[id]">) {
  const staff = await requireStaff();
  const { id } = await params;
  const sp = await searchParams;
  const tab: Tab = TABS.some(([t]) => t === sp.tab) ? (sp.tab as Tab) : "owner";
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();

  const db = await createClient();
  const { data: client } = await db.from("clients").select("*").eq("id", id).maybeSingle<ClientRow>();
  if (!client) notFound();

  const [{ data: businesses }, { data: documents }, { data: links }, { data: contracts }, { data: activity }, { data: users }] =
    await Promise.all([
      db.from("businesses").select("*").eq("client_id", id).order("created_at").returns<BusinessRow[]>(),
      db
        .from("documents")
        .select("id, client_id, business_id, type, original_name, mime_type, size_bytes, uploaded_by, access_link_id, verified_at, verified_by, created_at")
        .eq("client_id", id)
        .order("created_at", { ascending: false })
        .returns<DocumentRow[]>(),
      db
        .from("access_links")
        .select("id, client_id, contract_id, purpose, expires_at, revoked_at, last_opened_at, created_at")
        .eq("client_id", id)
        .order("created_at", { ascending: false })
        .returns<AccessLinkRow[]>(),
      db.from("contracts").select("id, status, program, total_fee_paise, parent_contract_id, created_at").eq("client_id", id).returns<
        Array<{ id: string; status: ContractStatus; program: string; total_fee_paise: number | null; parent_contract_id: string | null; created_at: string }>
      >(),
      db.from("activity_log").select("*").eq("client_id", id).order("created_at", { ascending: false }).limit(200).returns<ActivityRow[]>(),
      db.from("users").select("id, name"),
    ]);

  const names = new Map((users ?? []).map((u) => [u.id as string, u.name as string]));
  const status = recordStatus({ details_submitted_at: client.details_submitted_at, contracts: contracts ?? [] });
  const isAdmin = staff.role === "admin";
  const detailsLink = (links ?? []).find((l) => l.purpose === "details");
  const activeDetailsLink = detailsLink && isLinkUsable(detailsLink) ? detailsLink : null;

  return (
    <>
      <PageHeader
        back={{ href: "/clients", label: "Clients" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {client.full_name}
            <Badge tone={RECORD_STATUS_TONES[status]}>{RECORD_STATUS_LABELS[status]}</Badge>
          </span>
        }
        description={`Added ${formatDateIST(client.created_at)}${client.details_submitted_at ? ` · Details submitted ${formatDateTimeIST(client.details_submitted_at)}` : ""}`}
      />

      <nav className="-mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-stone-200 px-4 md:mx-0 md:px-0" aria-label="Client sections">
        {TABS.map(([key, label]) => (
          <Link
            key={key}
            href={`/clients/${id}?tab=${key}`}
            scroll={false}
            aria-current={tab === key ? "page" : undefined}
            className={cx(
              "-mb-px border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap",
              tab === key ? "border-brand-700 text-brand-700" : "border-transparent text-stone-500 hover:text-stone-800",
            )}
          >
            {label}
            {key === "documents" && documents && documents.length > 0 && (
              <span className="ml-1.5 text-xs text-stone-400">{documents.length}</span>
            )}
          </Link>
        ))}
      </nav>

      {tab === "owner" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
          <Card className="p-5 sm:p-6">
            <h2 className="mb-4 font-semibold">Owner details</h2>
            {isAdmin ? (
              <OwnerForm client={client} />
            ) : (
              <DefinitionList
                items={[
                  ["Full name", client.full_name],
                  ["Phone", client.phone],
                  ["WhatsApp", client.whatsapp],
                  ["Email", client.email],
                  ["Address", client.address],
                ]}
              />
            )}
          </Card>
          <div className="space-y-4">
            <DetailsLinkCard
              clientId={id}
              canEdit={isAdmin}
              active={
                activeDetailsLink
                  ? {
                      id: activeDetailsLink.id,
                      expiresAt: formatDateTimeIST(activeDetailsLink.expires_at),
                      lastOpenedAt: activeDetailsLink.last_opened_at ? formatDateTimeIST(activeDetailsLink.last_opened_at) : null,
                    }
                  : null
              }
            />
            <Card className="p-5 text-sm">
              <h3 className="font-medium">Data consent</h3>
              <p className="mt-1 text-stone-500">
                {client.data_consent_at
                  ? `Client agreed to the data notice on ${formatDateTimeIST(client.data_consent_at)}.`
                  : "Not yet given. The client is asked on their details page before anything is collected."}
              </p>
            </Card>
          </div>
        </div>
      )}

      {tab === "business" && (
        <div className="space-y-4">
          {(businesses ?? []).map((b) => (
            <Card key={b.id} className="p-5 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">{b.name}</h2>
                {b.signer_authority_confirmed_at ? (
                  <Badge tone="green">Signer confirmed {formatDateIST(b.signer_authority_confirmed_at)}</Badge>
                ) : (
                  <Badge tone="amber">Signer authority not confirmed</Badge>
                )}
              </div>
              {isAdmin ? (
                <BusinessForm clientId={id} business={b} />
              ) : (
                <DefinitionList
                  items={[
                    ["Type", b.type ? (b.type === "other" ? b.type_other : BUSINESS_TYPES[b.type]) : null],
                    ["Industry", b.industry],
                    ["GSTIN", b.gstin],
                    ["Website", b.website],
                    ["Address", b.address],
                    ["Signer's role", b.signer_role],
                  ]}
                />
              )}
            </Card>
          ))}
          {(businesses ?? []).length === 0 && !isAdmin && <EmptyState title="No business recorded yet" />}
          {isAdmin && (
            <Card className="p-5 sm:p-6">
              <h2 className="mb-4 font-semibold">{businesses?.length ? "Add another business" : "Add business"}</h2>
              <BusinessForm clientId={id} business={null} />
            </Card>
          )}
        </div>
      )}

      {tab === "documents" && (
        <DocumentsPanel
          clientId={id}
          canEdit={isAdmin}
          businesses={(businesses ?? []).map((b) => ({ id: b.id, name: b.name }))}
          documents={(documents ?? []).map((d) => ({
            id: d.id,
            type: d.type,
            businessName: businesses?.find((b) => b.id === d.business_id)?.name ?? null,
            originalName: d.original_name,
            sizeBytes: d.size_bytes,
            uploadedBy: d.uploaded_by ? (names.get(d.uploaded_by) ?? "Staff") : "Client (details link)",
            uploadedAt: formatDateTimeIST(d.created_at),
            verifiedAt: d.verified_at ? formatDateIST(d.verified_at) : null,
            verifiedBy: d.verified_by ? (names.get(d.verified_by) ?? "Staff") : null,
          }))}
        />
      )}

      {tab === "contracts" && (
        <div className="space-y-4">
          {isAdmin && (
            <div className="flex justify-end">
              <ButtonLink href={`/clients/${id}/contracts/new`}>New contract</ButtonLink>
            </div>
          )}
          {(contracts ?? []).length === 0 ? (
            <EmptyState title="No contracts yet">
              {isAdmin ? "Create one once the client has confirmed their details." : "Raja creates contracts here."}
            </EmptyState>
          ) : (
            <Card className="overflow-hidden">
              <ul className="divide-y divide-stone-100">
                {[...(contracts ?? [])]
                  .sort((a, b) => b.created_at.localeCompare(a.created_at))
                  .map((k) => (
                    <li key={k.id}>
                      <Link href={`/contracts/${k.id}`} className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-stone-50">
                        <div>
                          <p className="font-medium">{k.program}</p>
                          <p className="text-sm text-stone-500">
                            {k.total_fee_paise !== null ? formatPaise(k.total_fee_paise) : "Monthly"} · created {formatDateIST(k.created_at)}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          {k.parent_contract_id && <Badge tone="blue">Amendment</Badge>}
                          <Badge tone={RECORD_STATUS_TONES[k.status]}>{RECORD_STATUS_LABELS[k.status]}</Badge>
                        </div>
                      </Link>
                    </li>
                  ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      {tab === "payments" && (
        <Suspense fallback={<div className="space-y-4"><CardSkeleton lines={4} /><CardSkeleton /></div>}>
          <PaymentsTab clientId={id} isAdmin={isAdmin} names={names} />
        </Suspense>
      )}

      {tab === "activity" &&
        ((activity ?? []).length === 0 ? (
          <EmptyState title="No activity yet" />
        ) : (
          <Card>
            <ol className="divide-y divide-stone-100">
              {(activity ?? []).map((a) => (
                <li key={a.id} className="flex flex-col gap-0.5 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-sm text-stone-800">{describeActivity(a.action, a.details)}</span>
                  <span className="text-xs text-stone-500">
                    {a.user_id ? (names.get(a.user_id) ?? "Staff") : "Client"} · {formatDateTimeIST(a.created_at)}
                  </span>
                </li>
              ))}
            </ol>
          </Card>
        ))}
    </>
  );
}
