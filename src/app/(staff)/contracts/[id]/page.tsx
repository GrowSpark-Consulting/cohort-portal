import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card, DefinitionList, Notice, PageHeader } from "@/components/ui";
import { AgreementView } from "@/components/agreement-view";
import { formatDateIST, formatDateTimeIST, formatPaise } from "@/lib/format";
import { CONTRACT_STATUSES } from "@/lib/records";
import { RECORD_STATUS_TONES, todayIST } from "@/lib/client-status";
import { PLAN_LABELS, taxPaise } from "@/lib/contracts/dues";
import { durationText, finalAmountPaise } from "@/lib/agreement/context";
import { isLinkUsable } from "@/lib/links";
import { contractReference, currentTermsHash, loadContract, renderContract, templateLabel, validApproval } from "@/lib/contracts/load";
import { ContractActions } from "./contract-actions";

export const metadata = { title: "Contract" };

export default async function ContractPage({ params }: PageProps<"/contracts/[id]">) {
  const staff = await requireStaff();
  const { id } = await params;
  const db = await createClient();
  const b = await loadContract(db, id);
  if (!b) notFound();
  const c = b.contract;

  const accepted = b.acceptance;
  const agreementDate = accepted ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(accepted.accepted_at)) : todayIST();
  const rendered = renderContract(b, agreementDate);
  const hash = currentTermsHash(b);
  const approval = validApproval(b);

  const [{ data: users }, { data: links }, { data: amendments }, { data: signedDocs }] = await Promise.all([
    db.from("users").select("id, name"),
    db.from("access_links").select("id, expires_at, revoked_at, last_opened_at, created_at").eq("contract_id", id).eq("purpose", "agreement").order("created_at", { ascending: false }),
    db.from("contracts").select("id, status, created_at").eq("parent_contract_id", id).order("created_at"),
    c.accepted_offline && !accepted
      ? db.from("documents").select("id, original_name, created_at").eq("client_id", c.client_id).eq("type", "signed_agreement").eq("mime_type", "application/pdf").order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as Array<{ id: string; original_name: string | null; created_at: string }> }),
  ]);
  const names = new Map((users ?? []).map((u) => [u.id as string, u.name as string]));
  const openLink = (links ?? []).find((l) => isLinkUsable(l));
  const final = finalAmountPaise({ totalFeePaise: c.total_fee_paise === null ? null : Number(c.total_fee_paise), taxRate: c.tax_rate });
  const showProblems = ["draft", "awaiting_approval", "approved", "sent"].includes(c.status) && rendered.problems.length > 0;

  return (
    <>
      <PageHeader
        back={{ href: `/clients/${b.client.id}?tab=contracts`, label: b.client.full_name }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {c.program}
            <Badge tone={RECORD_STATUS_TONES[c.status]}>{CONTRACT_STATUSES[c.status]}</Badge>
            {c.parent_contract_id && <Badge tone="blue">Amendment</Badge>}
            {c.accepted_offline && <Badge tone="blue">Signed on paper</Badge>}
          </span>
        }
        description={`${b.client.full_name} · ${b.business.name} · ${contractReference(c.id)}`}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          {showProblems && (
            <Notice tone="amber">
              <p className="font-medium">Must be fixed before this can go ahead</p>
              <ul className="mt-1 list-disc pl-5">
                {rendered.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Notice>
          )}
          {c.parent_contract_id && (
            <Notice tone="blue">
              Amendment of <Link className="underline" href={`/contracts/${c.parent_contract_id}`}>an accepted contract</Link>. It needs approval and acceptance again.
            </Notice>
          )}

          <Card className="p-5 sm:p-6">
            <h2 className="mb-4 font-semibold">Key terms</h2>
            <DefinitionList
              items={[
                ["Business", b.business.name],
                ["Agreement template", templateLabel(b.template)],
                ["Start date", formatDateIST(c.start_date)],
                ["End date", c.end_date ? formatDateIST(c.end_date) : "Open-ended"],
                ["Duration", durationText({ ...agreementDataContract(c) })],
                ["Payment plan", PLAN_LABELS[c.plan_type]],
                ["Total fee", c.total_fee_paise === null ? "Not fixed (monthly)" : formatPaise(c.total_fee_paise)],
                ...(c.monthly_fee_paise ? ([["Monthly fee", formatPaise(c.monthly_fee_paise)]] as Array<[string, string]>) : []),
                ["Tax", c.tax_rate ? `${c.tax_rate}% (${formatPaise(taxPaise(Number(c.total_fee_paise), c.tax_rate))})` : "Not applicable"],
                ["Final amount", final === null ? "Not fixed (monthly)" : formatPaise(final)],
                ["Money-back commitment", c.money_back ? <Badge key="mb" tone="amber">On</Badge> : <Badge key="mb" tone="neutral">Off</Badge>],
                ["Scope of services", c.scope],
              ]}
            />
            <h3 className="mt-6 mb-2 text-sm font-medium text-stone-700">Dues</h3>
            <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 text-sm">
              {b.dues.map((d) => (
                <li key={d.id} className="flex justify-between px-4 py-2">
                  <span>
                    {d.number}. {formatDateIST(d.due_date)}
                  </span>
                  <span className="tabular-nums">{formatPaise(d.amount_paise)}</span>
                </li>
              ))}
              <li className="flex justify-between bg-stone-50 px-4 py-2 font-medium">
                <span>Total</span>
                <span className="tabular-nums">{rendered.duesTotal}</span>
              </li>
            </ul>
            {accepted && (
              <Link href={`/clients/${c.client_id}?tab=payments`} className="mt-3 inline-block text-sm font-medium text-brand-700 hover:underline">
                Payments, links and receipts →
              </Link>
            )}
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{accepted ? "Signed agreement" : "Full agreement"}</h2>
              {(accepted || rendered.blocks.length > 0) && (
                <a href={`/api/contracts/${id}/pdf`} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-brand-700 hover:underline">
                  {accepted ? (c.accepted_offline ? "Open signed scan (PDF)" : "Download signed PDF") : "Download review PDF"}
                </a>
              )}
            </div>
            {c.accepted_offline && (
              <p className="mb-4 text-sm text-stone-600">
                This client signed on paper. The uploaded signed PDF is the agreement{rendered.blocks.length ? "; the text below is the matching portal template, for reference." : "."}
                {!accepted && " Check the key terms against it before approving."}
              </p>
            )}
            {c.accepted_offline && !accepted && (
              <ul className="mb-4 space-y-1 text-sm">
                {(signedDocs ?? []).length === 0 ? (
                  <li className="text-amber-700">No signed agreement PDF uploaded yet (client&apos;s Documents tab).</li>
                ) : (
                  (signedDocs ?? []).map((d) => (
                    <li key={d.id}>
                      <a href={`/api/files/${d.id}`} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 hover:underline">
                        Open {d.original_name ?? "signed agreement"}
                      </a>
                    </li>
                  ))
                )}
              </ul>
            )}
            {rendered.blocks.length ? (
              <AgreementView blocks={rendered.blocks} dueLines={rendered.dueLines} duesTotal={rendered.duesTotal} />
            ) : (
              !c.accepted_offline && <p className="text-sm text-stone-500">Choose a template to see the agreement.</p>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <ContractActions
            contractId={id}
            clientId={b.client.id}
            role={staff.role}
            status={c.status}
            termsHash={hash}
            hasProblems={rendered.problems.length > 0}
            approvalValid={Boolean(approval)}
            offline={c.accepted_offline}
            signedDocs={(signedDocs ?? []).map((d) => ({ id: d.id, label: `${d.original_name ?? "Signed agreement"} (uploaded ${formatDateIST(d.created_at)})` }))}
            signerName={b.client.full_name}
            openLink={openLink ? { expiresAt: formatDateTimeIST(openLink.expires_at), lastOpenedAt: openLink.last_opened_at ? formatDateTimeIST(openLink.last_opened_at) : null } : null}
            today={todayIST()}
          />

          {accepted && (
            <Card className="p-5 text-sm">
              <h3 className="font-medium">Acceptance</h3>
              <dl className="mt-3 space-y-2">
                {[
                  ["Method", c.accepted_offline ? "Signed on paper, recorded by staff" : "In the portal, confirmed with an email code"],
                  [c.accepted_offline ? "Signed by" : "Typed name", accepted.typed_name],
                  ["Signer's role", accepted.signer_role ?? "—"],
                  ["Accepted", c.accepted_offline ? formatDateIST(accepted.accepted_at) : formatDateTimeIST(accepted.accepted_at)],
                  ["OTP verified", formatDateTimeIST(accepted.otp_verified_at)],
                  ["IP address", accepted.ip ?? "—"],
                  ["Browser", accepted.user_agent ?? "—"],
                  ["PDF fingerprint (SHA-256)", accepted.pdf_sha256],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-stone-500">{k}</dt>
                    <dd className="break-all text-stone-800">{v}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          )}

          <Card className="p-5 text-sm">
            <h3 className="font-medium">Approval history</h3>
            {b.approvals.length === 0 ? (
              <p className="mt-2 text-stone-500">No decisions yet.</p>
            ) : (
              <ol className="mt-3 space-y-3">
                {b.approvals.map((a) => (
                  <li key={a.id}>
                    <p>
                      <Badge tone={a.decision === "approved" ? "green" : "amber"}>{a.decision === "approved" ? "Approved" : "Returned"}</Badge>{" "}
                      <span className="text-stone-500">
                        by {names.get(a.user_id) ?? "Approver"}, {formatDateTimeIST(a.decided_at)}
                      </span>
                    </p>
                    {a.comment && <p className="mt-1 text-stone-700">“{a.comment}”</p>}
                    {a.decision === "approved" && a.terms_hash !== hash && !accepted && (
                      <p className="mt-1 text-xs text-amber-700">The terms changed after this approval, so it no longer counts.</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Card>

          {c.closed_on && (
            <Card className="p-5 text-sm">
              <h3 className="font-medium">{CONTRACT_STATUSES[c.status]}</h3>
              <p className="mt-1 text-stone-600">
                {formatDateIST(c.closed_on)}: {c.close_reason}
              </p>
            </Card>
          )}

          {(amendments ?? []).length > 0 && (
            <Card className="p-5 text-sm">
              <h3 className="font-medium">Amendments</h3>
              <ul className="mt-2 space-y-1">
                {(amendments ?? []).map((a) => (
                  <li key={a.id}>
                    <Link href={`/contracts/${a.id}`} className="text-brand-700 hover:underline">
                      {formatDateIST(a.created_at)} · {CONTRACT_STATUSES[a.status as keyof typeof CONTRACT_STATUSES]}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function agreementDataContract(c: { start_date: string | null; end_date: string | null; plan_type: "full" | "instalments" | "monthly" | "custom" }) {
  return {
    program: "",
    startDate: c.start_date,
    endDate: c.end_date,
    planType: c.plan_type,
    totalFeePaise: null,
    monthlyFeePaise: null,
    taxRate: null,
    moneyBack: false,
    scope: null,
  };
}
