import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildRenderInput, finalAmountPaise, type AgreementData } from "@/lib/agreement/context";
import { blocksToText, findMoneyBackLeaks, renderAgreement, unfilledPlaceholders, type Block, type DueLine } from "@/lib/agreement/render";
import { formatPaise } from "@/lib/format";
import { sumDues, type PlanType } from "@/lib/contracts/dues";
import { termsHash } from "@/lib/contracts/terms";
import type { BusinessRow, ClientRow, ContractStatus } from "@/lib/records";

export type ContractRow = {
  id: string;
  client_id: string;
  business_id: string;
  template_id: string | null;
  parent_contract_id: string | null;
  program_id: string | null;
  program: string;
  start_date: string | null;
  end_date: string | null;
  plan_type: PlanType;
  total_fee_paise: number | null;
  monthly_fee_paise: number | null;
  tax_rate: number | null;
  money_back: boolean;
  scope: string | null;
  status: ContractStatus;
  accepted_offline: boolean;
  closed_on: string | null;
  close_reason: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type DueRow = { id: string; contract_id: string; number: number; amount_paise: number; due_date: string; status: string };
export type TemplateRow = { id: string; name: string; version: number; body: string; published_at: string | null; created_at: string };
export type ApprovalRow = { id: string; contract_id: string; user_id: string; decision: "approved" | "returned"; comment: string | null; terms_hash: string; decided_at: string };
export type AcceptanceRow = {
  id: string;
  contract_id: string;
  template_id: string | null;
  typed_name: string;
  signer_role: string | null;
  statements: Array<{ key: string; text: string }>;
  pdf_path: string;
  pdf_sha256: string;
  otp_verified_at: string | null;
  ip: string | null;
  user_agent: string | null;
  accepted_at: string;
  approval_id: string | null;
  terms_hash: string | null;
};
export type Company = { legal_name: string; address: string | null; email: string | null; phone: string | null; gstin: string | null };

export type ContractBundle = {
  contract: ContractRow;
  client: ClientRow;
  business: BusinessRow;
  dues: DueRow[];
  template: TemplateRow | null;
  company: Company;
  approvals: ApprovalRow[];
  acceptance: AcceptanceRow | null;
};

/** Loads everything about a contract. Works with the staff client (RLS) or the server client. */
export async function loadContract(db: SupabaseClient, contractId: string): Promise<ContractBundle | null> {
  if (!/^[0-9a-f-]{36}$/.test(contractId)) return null;
  const { data: contract } = await db.from("contracts").select("*").eq("id", contractId).maybeSingle<ContractRow>();
  if (!contract) return null;
  const [client, business, dues, template, company, approvals, acceptance] = await Promise.all([
    db.from("clients").select("*").eq("id", contract.client_id).single<ClientRow>(),
    db.from("businesses").select("*").eq("id", contract.business_id).single<BusinessRow>(),
    db.from("dues").select("*").eq("contract_id", contractId).order("number").returns<DueRow[]>(),
    contract.template_id
      ? db.from("templates").select("*").eq("id", contract.template_id).single<TemplateRow>()
      : Promise.resolve({ data: null }),
    db.from("business_settings").select("legal_name, address, email, phone, gstin").single<Company>(),
    db.from("approvals").select("*").eq("contract_id", contractId).order("decided_at", { ascending: false }).returns<ApprovalRow[]>(),
    db.from("acceptances").select("*").eq("contract_id", contractId).maybeSingle<AcceptanceRow>(),
  ]);
  if (!client.data || !business.data) return null;
  return {
    contract: { ...contract, tax_rate: contract.tax_rate === null ? null : Number(contract.tax_rate) },
    client: client.data,
    business: business.data,
    dues: (dues.data ?? []).map((d) => ({ ...d, amount_paise: Number(d.amount_paise) })),
    template: (template.data as TemplateRow | null) ?? null,
    company: company.data ?? { legal_name: "Grow Spark Consulting", address: null, email: null, phone: null, gstin: null },
    approvals: approvals.data ?? [],
    acceptance: acceptance.data ?? null,
  };
}

export function currentTermsHash(b: ContractBundle): string {
  const c = b.contract;
  return termsHash({
    businessId: c.business_id,
    templateId: c.template_id,
    program: c.program,
    startDate: c.start_date,
    endDate: c.end_date,
    planType: c.plan_type,
    totalFeePaise: c.total_fee_paise === null ? null : Number(c.total_fee_paise),
    monthlyFeePaise: c.monthly_fee_paise === null ? null : Number(c.monthly_fee_paise),
    taxRate: c.tax_rate,
    moneyBack: c.money_back,
    scope: c.scope,
    acceptedOffline: c.accepted_offline,
    dues: b.dues.map((d) => ({ number: d.number, amountPaise: d.amount_paise, dueDate: d.due_date })),
  });
}

/** The latest decision, if it is an approval of exactly the current terms. */
export function validApproval(b: ContractBundle): ApprovalRow | null {
  const latest = b.approvals[0];
  if (!latest || latest.decision !== "approved") return null;
  return latest.terms_hash === currentTermsHash(b) ? latest : null;
}

export type RenderedAgreement = {
  blocks: Block[];
  dueLines: DueLine[];
  duesTotal: string;
  text: string;
  problems: string[];
};

export function agreementData(b: ContractBundle, agreementDate: string): AgreementData {
  const c = b.contract;
  return {
    contract: {
      program: c.program,
      startDate: c.start_date,
      endDate: c.end_date,
      planType: c.plan_type,
      totalFeePaise: c.total_fee_paise === null ? null : Number(c.total_fee_paise),
      monthlyFeePaise: c.monthly_fee_paise === null ? null : Number(c.monthly_fee_paise),
      taxRate: c.tax_rate,
      moneyBack: c.money_back,
      scope: c.scope,
    },
    client: { fullName: b.client.full_name, address: b.client.address, email: b.client.email, phone: b.client.phone, whatsapp: b.client.whatsapp },
    business: {
      name: b.business.name,
      type: b.business.type,
      typeOther: b.business.type_other,
      address: b.business.address,
      gstin: b.business.gstin,
      signerRole: b.business.signer_role,
    },
    company: { legalName: b.company.legal_name, address: b.company.address, email: b.company.email, phone: b.company.phone },
    dues: b.dues.map((d) => ({ number: d.number, amountPaise: d.amount_paise, dueDate: d.due_date })),
    agreementDate,
  };
}

/** Renders the agreement and lists anything that must block approval or acceptance. */
export function renderContract(b: ContractBundle, agreementDate: string): RenderedAgreement {
  const problems: string[] = [];
  if (!b.template) {
    if (!b.contract.accepted_offline) {
      return { blocks: [], dueLines: [], duesTotal: formatPaise(0), text: "", problems: ["Choose an agreement template."] };
    }
    // Signed on paper without a portal template: only the money checks apply.
    if (b.dues.length === 0) problems.push("The contract has no dues.");
    const final = finalAmountPaise({ totalFeePaise: b.contract.total_fee_paise, taxRate: b.contract.tax_rate });
    const total = sumDues(b.dues.map((d) => ({ amountPaise: d.amount_paise })));
    if (final !== null && total !== final) problems.push("The dues do not add up to the final amount.");
    return { blocks: [], dueLines: [], duesTotal: formatPaise(total), text: "", problems };
  }
  if (!b.template.published_at) problems.push("The template version is not published.");
  const { input, dueLines } = buildRenderInput(agreementData(b, agreementDate));
  const blocks = renderAgreement(b.template.body, input);
  const text = blocksToText(blocks);
  if (!b.contract.money_back) {
    for (const leak of findMoneyBackLeaks(text)) problems.push(`Money-back is off, but the agreement still mentions it: ${leak}`);
  }
  for (const p of unfilledPlaceholders(text)) problems.push(`The template has an unknown placeholder {{${p}}}.`);
  const final = finalAmountPaise({ totalFeePaise: b.contract.total_fee_paise, taxRate: b.contract.tax_rate });
  if (final !== null && sumDues(b.dues.map((d) => ({ amountPaise: d.amount_paise }))) !== final) {
    problems.push("The dues do not add up to the final amount.");
  }
  if (b.dues.length === 0) problems.push("The contract has no dues.");
  if (b.contract.money_back && b.contract.plan_type === "monthly" && b.contract.end_date === null) {
    problems.push("Money-back must stay off for open-ended monthly plans.");
  }
  return {
    blocks,
    dueLines,
    duesTotal: formatPaise(sumDues(b.dues.map((d) => ({ amountPaise: d.amount_paise })))),
    text,
    problems,
  };
}

export function templateLabel(t: { name: string; version: number } | null): string {
  if (!t) return "No template";
  return `${t.name === "cohort" ? "12-month cohort" : t.name === "consulting" ? "Personalised / monthly consulting" : t.name} agreement, version ${t.version}`;
}

export function contractReference(id: string): string {
  return `GS-${id.slice(0, 8).toUpperCase()}`;
}
