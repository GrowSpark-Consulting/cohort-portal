"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, Field, Input, Notice, Select, Textarea, cx } from "@/components/ui";
import { AgreementView } from "@/components/agreement-view";
import { buildRenderInput, finalAmountPaise, type AgreementData } from "@/lib/agreement/context";
import { blocksToText, findMoneyBackLeaks, renderAgreement } from "@/lib/agreement/render";
import { generateDues, PLAN_LABELS, sumDues, type PlanType } from "@/lib/contracts/dues";
import { formatPaise, rupeesToPaise } from "@/lib/format";
import { saveContract, type ContractInput } from "./actions";

export type BuilderOption = { id: string; name: string };
export type BuilderTemplate = { id: string; name: string; version: number; body: string; label: string };
export type BuilderProgram = { id: string; name: string; kind: "cohort" | "consulting" };
export type BuilderValues = Omit<ContractInput, "clientId" | "contractId"> & { instalments: number };

const paiseToRupees = (p: number) => (p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2));

export function ContractBuilder({
  clientId,
  contractId,
  businesses,
  programs,
  templates,
  preview,
  initial,
  approvedWarning,
}: {
  clientId: string;
  contractId: string | null;
  businesses: Array<BuilderOption & { data: AgreementData["business"] }>;
  programs: BuilderProgram[];
  templates: BuilderTemplate[];
  preview: { client: AgreementData["client"]; company: AgreementData["company"]; today: string };
  initial: BuilderValues;
  approvedWarning: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<BuilderValues>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const openEnded = v.planType === "monthly" && v.endDate === null;
  const totalPaise = v.planType === "monthly" ? null : rupeesToPaise(v.totalFee);
  const taxRate = v.taxRate.trim() === "" ? null : Number(v.taxRate);
  const final = totalPaise === null ? null : finalAmountPaise({ totalFeePaise: Number(totalPaise), taxRate: Number.isFinite(taxRate) ? taxRate : null });

  function set<K extends keyof BuilderValues>(key: K, value: BuilderValues[K]) {
    setV((prev) => regenerate({ ...prev, [key]: value }, key));
  }

  /** Recreates the dues whenever the plan, fee or dates change (not for custom plans). */
  function regenerate(next: BuilderValues, changed: keyof BuilderValues): BuilderValues {
    const triggers: Array<keyof BuilderValues> = ["planType", "totalFee", "monthlyFee", "taxRate", "startDate", "endDate", "instalments"];
    if (!triggers.includes(changed) || next.planType === "custom" || !next.startDate) return next;
    const total = next.planType === "monthly" ? null : rupeesToPaise(next.totalFee);
    const rate = next.taxRate.trim() === "" ? null : Number(next.taxRate);
    const fin = total === null ? null : finalAmountPaise({ totalFeePaise: Number(total), taxRate: Number.isFinite(rate) ? rate : null });
    const monthly = rupeesToPaise(next.monthlyFee);
    const dues = generateDues({
      plan: next.planType,
      startDate: next.startDate,
      endDate: next.endDate,
      finalAmountPaise: fin,
      monthlyFeePaise: monthly === null ? null : Number(monthly),
      instalments: next.instalments,
    });
    return { ...next, dues: dues.map((d) => ({ amount: paiseToRupees(d.amountPaise), dueDate: d.dueDate })) };
  }

  const duesPaise = v.dues.map((d, i) => ({ number: i + 1, amountPaise: Number(rupeesToPaise(d.amount) ?? 0n), dueDate: d.dueDate }));
  const duesTotal = sumDues(duesPaise);
  const target = v.planType === "monthly" ? null : final;
  const mismatch = target !== null && duesTotal !== target;

  const template = templates.find((t) => t.id === v.templateId) ?? null;
  const business = businesses.find((b) => b.id === v.businessId) ?? null;
  const program = programs.find((p) => p.id === v.programId) ?? null;

  const rendered = useMemo(() => {
    if (!template || !business) return null;
    const data: AgreementData = {
      contract: {
        program: program?.name ?? "",
        startDate: v.startDate || null,
        endDate: v.endDate,
        planType: v.planType,
        totalFeePaise: v.planType === "monthly" ? (openEnded ? null : duesTotal) : totalPaise === null ? null : Number(totalPaise),
        monthlyFeePaise: v.planType === "monthly" ? Number(rupeesToPaise(v.monthlyFee) ?? 0n) || null : null,
        taxRate: Number.isFinite(taxRate) ? taxRate : null,
        moneyBack: v.moneyBack,
        scope: v.scope,
      },
      client: preview.client,
      business: business.data,
      company: preview.company,
      dues: duesPaise,
      agreementDate: preview.today,
    };
    const { input, dueLines } = buildRenderInput(data);
    const blocks = renderAgreement(template.body, input);
    return { blocks, dueLines, leaks: v.moneyBack ? [] : findMoneyBackLeaks(blocksToText(blocks)) };
  }, [template, business, program, v, openEnded, duesTotal, totalPaise, taxRate, duesPaise, preview]);

  function save() {
    setMessage(null);
    start(async () => {
      const { instalments: _n, ...rest } = v;
      void _n;
      const r = await saveContract({ ...rest, clientId, contractId });
      if (r.ok) {
        router.push(`/contracts/${r.contractId}`);
        router.refresh();
      } else {
        setErrors(r.errors ?? {});
        setMessage(r.message);
      }
    });
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        {approvedWarning && (
          <Notice tone="amber">This contract is approved. Saving any change to its terms cancels the approval and any open agreement link.</Notice>
        )}
        {message && <Notice tone="red">{message}</Notice>}

        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="font-semibold">Program</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business" name="businessId" error={errors.businessId} required>
              <Select name="businessId" value={v.businessId} onChange={(e) => set("businessId", e.target.value)} error={errors.businessId}>
                <option value="">Choose…</option>
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Program" name="programId" error={errors.programId} required>
              <Select
                name="programId"
                value={v.programId}
                onChange={(e) => {
                  const p = programs.find((x) => x.id === e.target.value);
                  const t = templates.find((x) => x.name === p?.kind);
                  setV((prev) => ({ ...prev, programId: e.target.value, templateId: t?.id ?? prev.templateId }));
                }}
                error={errors.programId}
              >
                <option value="">Choose…</option>
                {programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <label className={cx("flex items-start gap-3 rounded-xl border p-4 sm:col-span-2", v.acceptedOffline ? "border-sky-300 bg-sky-50" : "border-stone-200")}>
              <input
                type="checkbox"
                checked={v.acceptedOffline}
                onChange={(e) => set("acceptedOffline", e.target.checked)}
                className="mt-0.5 size-5 accent-brand-700"
              />
              <span className="text-sm">
                <span className="font-medium">Already signed on paper</span>
                <br />
                <span className="text-stone-600">
                  For existing clients. Enter the terms exactly as signed; after Pragadheesh approves them, record the acceptance with the
                  uploaded signed PDF instead of sending a link. Past payments can then be entered with their real dates.
                </span>
              </span>
            </label>
            <div className="sm:col-span-2">
              <Field
                label="Agreement template"
                name="templateId"
                error={errors.templateId}
                required={!v.acceptedOffline}
                hint={v.acceptedOffline ? "Optional for a paper agreement." : templates.length === 0 ? "No published template yet. Publish one in Settings first." : undefined}
              >
                <Select name="templateId" value={v.templateId} onChange={(e) => set("templateId", e.target.value)} error={errors.templateId}>
                  <option value="">{v.acceptedOffline ? "None (paper agreement only)" : "Choose…"}</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </div>
        </Card>

        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="font-semibold">Dates and fee</h2>
          <Field label="Payment plan" name="planType">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(PLAN_LABELS) as PlanType[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => set("planType", p)}
                  className={cx(
                    "rounded-lg border px-3 py-2 text-sm font-medium",
                    v.planType === p ? "border-brand-700 bg-brand-50 text-brand-700" : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50",
                  )}
                >
                  {PLAN_LABELS[p]}
                </button>
              ))}
            </div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Start date" name="startDate" error={errors.startDate} required>
              <Input name="startDate" type="date" value={v.startDate} onChange={(e) => set("startDate", e.target.value)} error={errors.startDate} />
            </Field>
            <Field label="End date" name="endDate" error={errors.endDate} required={v.planType !== "monthly"} hint={v.planType === "monthly" ? "Leave blank for open-ended (dues are created for the next 3 months)." : undefined}>
              <Input name="endDate" type="date" value={v.endDate ?? ""} onChange={(e) => set("endDate", e.target.value || null)} error={errors.endDate} />
            </Field>
            {v.planType === "monthly" ? (
              <Field label="Monthly fee (₹)" name="monthlyFee" error={errors.monthlyFee} required>
                <Input name="monthlyFee" inputMode="decimal" value={v.monthlyFee} onChange={(e) => set("monthlyFee", e.target.value)} error={errors.monthlyFee} />
              </Field>
            ) : (
              <Field label="Total fee (₹)" name="totalFee" error={errors.totalFee} required>
                <Input name="totalFee" inputMode="decimal" value={v.totalFee} onChange={(e) => set("totalFee", e.target.value)} error={errors.totalFee} placeholder="1,20,000" />
              </Field>
            )}
            <Field label="Tax rate (%)" name="taxRate" error={errors.taxRate} hint="Blank means Not applicable, as in the current agreement.">
              <Input name="taxRate" inputMode="decimal" value={v.taxRate} onChange={(e) => set("taxRate", e.target.value)} error={errors.taxRate} disabled={v.planType === "monthly"} />
            </Field>
            {v.planType === "instalments" && (
              <Field label="Number of instalments" name="instalments">
                <Select name="instalments" value={String(v.instalments)} onChange={(e) => set("instalments", Number(e.target.value))}>
                  {[2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n} equal instalments
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          {final !== null && (
            <p className="text-sm text-stone-600">
              Final amount: <strong className="text-stone-900">{formatPaise(final)}</strong>
            </p>
          )}
        </Card>

        <Card className="space-y-3 p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Dues</h2>
            <span className={cx("text-sm tabular-nums", mismatch ? "text-red-600" : "text-stone-500")}>
              {formatPaise(duesTotal)}
              {target !== null && ` of ${formatPaise(target)}`}
            </span>
          </div>
          {errors.dues && <Notice tone="red">{errors.dues}</Notice>}
          <ul className="space-y-2">
            {v.dues.map((d, i) => (
              <li key={i} className="grid grid-cols-[2rem_1fr_1fr_auto] items-center gap-2">
                <span className="text-sm text-stone-500">{i + 1}</span>
                <input
                  aria-label={`Due ${i + 1} amount in rupees`}
                  inputMode="decimal"
                  value={d.amount}
                  onChange={(e) => setV((p) => ({ ...p, dues: p.dues.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)) }))}
                  className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
                <input
                  aria-label={`Due ${i + 1} date`}
                  type="date"
                  value={d.dueDate}
                  onChange={(e) => setV((p) => ({ ...p, dues: p.dues.map((x, j) => (j === i ? { ...x, dueDate: e.target.value } : x)) }))}
                  className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  aria-label={`Remove due ${i + 1}`}
                  onClick={() => setV((p) => ({ ...p, dues: p.dues.filter((_, j) => j !== i) }))}
                  className="rounded-lg px-2 py-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="ghost"
            className="px-2 py-1"
            onClick={() => setV((p) => ({ ...p, dues: [...p.dues, { amount: "", dueDate: p.dues.at(-1)?.dueDate ?? p.startDate }] }))}
          >
            + Add due
          </Button>
        </Card>

        <Card className="space-y-4 p-5 sm:p-6">
          <h2 className="font-semibold">Money-back and scope</h2>
          <label className={cx("flex items-start gap-3 rounded-xl border p-4", v.moneyBack ? "border-spark-500 bg-amber-50" : "border-stone-200")}>
            <input
              type="checkbox"
              checked={v.moneyBack}
              disabled={openEnded}
              onChange={(e) => set("moneyBack", e.target.checked)}
              className="mt-0.5 size-5 accent-brand-700"
            />
            <span className="text-sm">
              <span className="font-medium">Money-back commitment</span>
              <br />
              <span className="text-stone-600">
                {openEnded
                  ? "Not available for open-ended monthly plans."
                  : v.moneyBack
                    ? "On: Section 6 and every money-back reference stay in the agreement."
                    : "Off (default): every money-back reference is removed from the agreement."}
              </span>
            </span>
          </label>
          {errors.moneyBack && <p className="text-xs text-red-600">{errors.moneyBack}</p>}
          <Field label="Scope of services" name="scope" error={errors.scope}>
            <Textarea name="scope" rows={5} value={v.scope} onChange={(e) => set("scope", e.target.value)} error={errors.scope} />
          </Field>
        </Card>

        <div className="flex gap-2">
          <Button type="button" onClick={save} disabled={pending}>
            {pending ? "Saving…" : "Save contract"}
          </Button>
        </div>
      </div>

      <Card className="h-fit p-5 sm:p-6 xl:sticky xl:top-6">
        <h2 className="mb-1 font-semibold">Agreement preview</h2>
        <p className="mb-4 text-xs text-stone-500">Exactly what the client will read, with today as the agreement date.</p>
        {rendered?.leaks.length ? (
          <div className="mb-4">
            <Notice tone="red">Money-back is off but the template still mentions it. Fix the template before submitting.</Notice>
          </div>
        ) : null}
        {rendered ? (
          <div className="max-h-[75vh] overflow-y-auto pr-2">
            <AgreementView blocks={rendered.blocks} dueLines={rendered.dueLines} duesTotal={formatPaise(duesTotal)} />
          </div>
        ) : (
          <p className="text-sm text-stone-500">
            {v.acceptedOffline && !template ? "Signed on paper: the uploaded signed PDF is the agreement." : "Choose the business and template to see the agreement."}
          </p>
        )}
      </Card>
    </div>
  );
}
