import { formatDateIST, formatPaise } from "@/lib/format";
import { BUSINESS_TYPES, type BusinessType } from "@/lib/records";
import { monthsBetween, sumDues, taxPaise, type PlanType } from "@/lib/contracts/dues";
import type { DueLine, RenderInput } from "./render";

export type AgreementData = {
  contract: {
    program: string;
    startDate: string | null;
    endDate: string | null;
    planType: PlanType;
    totalFeePaise: number | null;
    monthlyFeePaise: number | null;
    taxRate: number | null;
    moneyBack: boolean;
    scope: string | null;
  };
  client: { fullName: string; address: string | null; email: string | null; phone: string | null; whatsapp: string | null };
  business: { name: string; type: BusinessType | null; typeOther: string | null; address: string | null; gstin: string | null; signerRole: string | null };
  company: { legalName: string; address: string | null; email: string | null; phone: string | null };
  dues: Array<{ number: number; amountPaise: number; dueDate: string }>;
  /** Acceptance date for the signed copy; today for previews. YYYY-MM-DD. */
  agreementDate: string;
};

const NOT_GIVEN = "Not provided";

export function durationText(c: AgreementData["contract"]): string {
  if (!c.startDate) return NOT_GIVEN;
  if (!c.endDate) return c.planType === "monthly" ? "Month to month, until ended under the exit terms" : NOT_GIVEN;
  const months = monthsBetween(c.startDate, c.endDate);
  return `${months} month${months === 1 ? "" : "s"}`;
}

export function finalAmountPaise(c: { totalFeePaise: number | null; taxRate: number | null }): number | null {
  return c.totalFeePaise === null ? null : c.totalFeePaise + taxPaise(c.totalFeePaise, c.taxRate);
}

export function buildRenderInput(data: AgreementData): { input: RenderInput; dueLines: DueLine[] } {
  const c = data.contract;
  const final = finalAmountPaise(c);
  const tax = taxPaise(c.totalFeePaise, c.taxRate);
  const fixedFee = c.totalFeePaise !== null;
  const businessType = data.business.type
    ? data.business.type === "other"
      ? data.business.typeOther || BUSINESS_TYPES.other
      : BUSINESS_TYPES[data.business.type]
    : NOT_GIVEN;

  const values: RenderInput["values"] = {
    agreement_date: formatDateIST(data.agreementDate),
    company_name: data.company.legalName,
    company_address: data.company.address || NOT_GIVEN,
    company_email: data.company.email || NOT_GIVEN,
    company_phone: data.company.phone || NOT_GIVEN,
    client_name: data.client.fullName,
    client_address: data.client.address || NOT_GIVEN,
    client_email: data.client.email || NOT_GIVEN,
    client_phone: data.client.phone || NOT_GIVEN,
    client_whatsapp: data.client.whatsapp || data.client.phone || NOT_GIVEN,
    business_name: data.business.name,
    business_type: businessType,
    business_address: data.business.address || NOT_GIVEN,
    business_gstin: data.business.gstin || "Not registered",
    signer_role: data.business.signerRole || NOT_GIVEN,
    program_name: c.program,
    duration: durationText(c),
    start_date: formatDateIST(c.startDate),
    end_date: c.endDate ? formatDateIST(c.endDate) : "Open-ended",
    total_fee: fixedFee ? formatPaise(c.totalFeePaise) : "Not fixed (monthly plan)",
    monthly_fee: c.monthlyFeePaise ? `${formatPaise(c.monthlyFeePaise)} per month` : NOT_GIVEN,
    tax: c.taxRate ? `${Number(c.taxRate)}% (${formatPaise(tax)})` : "Not applicable",
    final_amount: final !== null ? formatPaise(final) : "Not fixed (monthly plan)",
    instalment_count: String(data.dues.length),
    scope: c.scope?.trim() || NOT_GIVEN,
  };

  const flags: RenderInput["flags"] = {
    money_back: c.moneyBack,
    fixed_fee: fixedFee,
    open_ended: !fixedFee,
    instalments: c.planType === "instalments",
    monthly: c.planType === "monthly",
    tax: Boolean(c.taxRate),
  };

  const dueLines: DueLine[] = [...data.dues]
    .sort((a, b) => a.number - b.number)
    .map((d) => ({ number: d.number, dueDate: formatDateIST(d.dueDate), amount: formatPaise(d.amountPaise) }));

  return { input: { values, flags }, dueLines };
}

export function duesTotalText(dues: AgreementData["dues"]): string {
  return formatPaise(sumDues(dues));
}
