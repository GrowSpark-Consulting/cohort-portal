"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Badge, Button, Card, Field, Input, Notice, Select } from "@/components/ui";
import { CopyButton } from "@/components/copy-button";
import { createClient } from "@/lib/supabase/browser";
import { FILES_BUCKET } from "@/lib/storage";
import { ACCEPT_ATTRIBUTE, checkUploadRequest } from "@/lib/files";
import { formatDateIST, formatDateTimeIST, formatPaise } from "@/lib/format";
import { METHOD_LABELS } from "@/lib/payments/method-labels";
import { LATE_DAYS_LIMIT, type ContractMoney, type DueSummary } from "@/lib/payments/summary";
import { beginStaffUpload, finishStaffUpload } from "../actions";
import {
  addNextMonthlyDue,
  cancelDue,
  cancelLink,
  cancelPaymentsPageLink,
  checkLink,
  createLinkForDue,
  createPaymentsPageLink,
  recordManualPayment,
  recordRefund,
  reversePayment,
  type ActionResult,
  type CreatedLink,
} from "../../payments/actions";

export type PanelContract = {
  id: string;
  reference: string;
  program: string;
  businessName: string;
  status: string;
  moneyBack: boolean;
  openEndedMonthly: boolean;
  closed: boolean;
  money: ContractMoney;
  dues: Array<DueSummary & { link: { id: string; url: string; createdAt: string } | null }>;
  payments: Array<{
    id: string;
    receipt: string;
    dueNumber: number;
    amountPaise: number;
    method: string;
    reference: string | null;
    paidAt: string;
    recordedBy: string;
    screenshotId: string | null;
    reversed: { at: string; reason: string } | null;
  }>;
  refunds: Array<{ id: string; amountPaise: number; reason: string; reference: string | null; refundedAt: string; recordedBy: string }>;
  pageLink: { expiresAt: string; lastOpenedAt: string | null } | null;
};

const STATUS_LABEL: Record<string, string> = { accepted: "Accepted", active: "Active", completed: "Completed", ended_early: "Ended early" };
const rupees = (paise: number) => (paise / 100).toFixed(2).replace(/\.00$/, "");

function Tile({ label, value, tone }: { label: string; value: string; tone?: "red" }) {
  return (
    <div className={`rounded-xl px-4 py-3 ring-1 ${tone === "red" ? "bg-red-50 ring-red-200" : "bg-stone-50 ring-stone-200"}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</p>
      <p className={`mt-0.5 text-base font-semibold ${tone === "red" ? "text-red-800" : "text-stone-900"}`}>{value}</p>
    </div>
  );
}

function DueStatus({ d, moneyBack }: { d: DueSummary; moneyBack: boolean }) {
  if (d.status === "cancelled") return <Badge>Cancelled</Badge>;
  if (d.outstandingPaise === 0) {
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <Badge tone="green">Paid {d.settledOn ? formatDateIST(d.settledOn) : ""}</Badge>
        {d.lateDays > 0 && (
          <Badge tone={d.lateDays > LATE_DAYS_LIMIT ? "red" : "amber"}>
            {d.lateDays} {d.lateDays === 1 ? "day" : "days"} late{moneyBack && d.lateDays > LATE_DAYS_LIMIT ? " (affects money-back)" : ""}
          </Badge>
        )}
      </span>
    );
  }
  if (d.overdueDays > 0) {
    return (
      <Badge tone="red">
        Overdue {d.overdueDays} {d.overdueDays === 1 ? "day" : "days"}
      </Badge>
    );
  }
  return <Badge tone="blue">{d.paidPaise > 0 ? "Part paid" : "Pending"}</Badge>;
}

export function PaymentsPanel({
  clientId,
  contract: c,
  canEdit,
  razorpayReady,
  today,
}: {
  clientId: string;
  contract: PanelContract;
  canEdit: boolean;
  razorpayReady: boolean;
  today: string;
}) {
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [recordingFor, setRecordingFor] = useState<string | null>(null);
  const [reversing, setReversing] = useState<string | null>(null);
  const [showRefund, setShowRefund] = useState(false);
  const [pending, start] = useTransition();

  function run(action: () => Promise<ActionResult>, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setNote(null);
    start(async () => {
      const r = await action();
      setNote({ ok: r.ok, text: r.message ?? (r.ok ? "Done." : "Something went wrong.") });
    });
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-stone-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link href={`/contracts/${c.id}`} className="font-semibold hover:underline">
            {c.program}
          </Link>
          <p className="text-sm text-stone-500">
            {c.businessName} · {c.reference}
          </p>
        </div>
        <div className="flex gap-2">
          <Badge tone={c.closed ? "neutral" : "green"}>{STATUS_LABEL[c.status] ?? c.status}</Badge>
          <Badge tone={c.moneyBack ? "amber" : "neutral"}>Money-back {c.moneyBack ? "on" : "off"}</Badge>
        </div>
      </div>

      <div className="space-y-6 px-5 py-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Dues" value={formatPaise(c.money.duesPaise)} />
          <Tile label="Paid" value={formatPaise(c.money.paidPaise)} />
          <Tile label="Outstanding" value={formatPaise(c.money.outstandingPaise)} tone={c.money.overduePaise > 0 ? "red" : undefined} />
          <Tile label="Refunded" value={formatPaise(c.money.refundedPaise)} />
        </div>

        {note && <Notice tone={note.ok ? "green" : "red"}>{note.text}</Notice>}

        <section>
          <h3 className="text-sm font-semibold text-stone-900">Dues</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                  <th className="py-2 pr-3 font-medium">#</th>
                  <th className="py-2 pr-3 font-medium">Due date</th>
                  <th className="py-2 pr-3 text-right font-medium">Amount</th>
                  <th className="py-2 pr-3 text-right font-medium">Left</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {c.dues.map((d) => (
                  <DueRows
                    key={d.id}
                    d={d}
                    c={c}
                    clientId={clientId}
                    canEdit={canEdit}
                    razorpayReady={razorpayReady}
                    pending={pending}
                    today={today}
                    recording={recordingFor === d.id}
                    onRecord={() => setRecordingFor(recordingFor === d.id ? null : d.id)}
                    onRecorded={(r) => {
                      setNote({ ok: r.ok, text: r.message ?? "" });
                      if (r.ok) setRecordingFor(null);
                    }}
                    run={run}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {canEdit && c.openEndedMonthly && !c.closed && (
            <Button variant="secondary" className="mt-3" disabled={pending} onClick={() => run(() => addNextMonthlyDue(c.id))}>
              Add next month&apos;s due
            </Button>
          )}
        </section>

        <section>
          <h3 className="text-sm font-semibold text-stone-900">Payments</h3>
          {c.payments.length === 0 ? (
            <p className="mt-2 text-sm text-stone-500">No payments yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-stone-100 rounded-xl border border-stone-200">
              {c.payments.map((p) => (
                <li key={p.id} className="px-4 py-3 text-sm">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className={p.reversed ? "text-stone-400 line-through" : "font-medium"}>
                        {formatPaise(p.amountPaise)} <span className="font-normal text-stone-500">· due {p.dueNumber}</span>
                      </p>
                      <p className="text-stone-500">
                        {formatDateIST(p.paidAt)} · {METHOD_LABELS[p.method] ?? p.method}
                        {p.reference ? ` · ${p.reference}` : ""} · by {p.recordedBy}
                      </p>
                      {p.reversed && (
                        <p className="text-red-700">
                          Reversed {formatDateTimeIST(p.reversed.at)}: {p.reversed.reason}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <a href={`/api/payments/${p.id}/receipt`} target="_blank" className="font-medium text-brand-700 underline underline-offset-2">
                        {p.receipt}
                      </a>
                      {p.screenshotId && (
                        <a href={`/api/files/${p.screenshotId}`} target="_blank" className="text-stone-600 underline underline-offset-2">
                          Screenshot
                        </a>
                      )}
                      {canEdit && !p.reversed && (
                        <button type="button" className="text-red-700 hover:underline" onClick={() => setReversing(reversing === p.id ? null : p.id)}>
                          Reverse
                        </button>
                      )}
                    </div>
                  </div>
                  {reversing === p.id && (
                    <ReverseForm
                      pending={pending}
                      onCancel={() => setReversing(null)}
                      onSubmit={(reason) =>
                        run(async () => {
                          const r = await reversePayment(p.id, reason);
                          if (r.ok) setReversing(null);
                          return r.errors?.reason ? { ok: false, message: r.errors.reason } : r;
                        })
                      }
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-stone-900">Refunds</h3>
            {canEdit && c.money.paidPaise > c.money.refundedPaise && (
              <button type="button" className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setShowRefund(!showRefund)}>
                {showRefund ? "Close" : "Record a refund"}
              </button>
            )}
          </div>
          {c.refunds.length === 0 && !showRefund && <p className="mt-2 text-sm text-stone-500">No refunds.</p>}
          {c.refunds.length > 0 && (
            <ul className="mt-2 divide-y divide-stone-100 rounded-xl border border-stone-200">
              {c.refunds.map((r) => (
                <li key={r.id} className="px-4 py-3 text-sm">
                  <p className="font-medium">{formatPaise(r.amountPaise)}</p>
                  <p className="text-stone-500">
                    {formatDateIST(r.refundedAt)} · {r.reason}
                    {r.reference ? ` · ${r.reference}` : ""} · by {r.recordedBy}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {showRefund && (
            <RefundForm
              contractId={c.id}
              maxPaise={c.money.paidPaise - c.money.refundedPaise}
              today={today}
              onDone={(r) => {
                setNote({ ok: r.ok, text: r.message ?? "" });
                if (r.ok) setShowRefund(false);
              }}
            />
          )}
        </section>

        {canEdit && <PaymentsPageLink contractId={c.id} active={c.pageLink} />}
      </div>
    </Card>
  );
}

function DueRows({
  d,
  c,
  clientId,
  canEdit,
  razorpayReady,
  pending,
  today,
  recording,
  onRecord,
  onRecorded,
  run,
}: {
  d: PanelContract["dues"][number];
  c: PanelContract;
  clientId: string;
  canEdit: boolean;
  razorpayReady: boolean;
  pending: boolean;
  today: string;
  recording: boolean;
  onRecord: () => void;
  onRecorded: (r: ActionResult) => void;
  run: (action: () => Promise<ActionResult>, confirmText?: string) => void;
}) {
  const open = d.status !== "cancelled" && d.outstandingPaise > 0;
  return (
    <>
      <tr className="align-top">
        <td className="py-3 pr-3 text-stone-500">{d.number}</td>
        <td className="whitespace-nowrap py-3 pr-3">{formatDateIST(d.dueDate)}</td>
        <td className="py-3 pr-3 text-right tabular-nums">{formatPaise(d.amountPaise)}</td>
        <td className="py-3 pr-3 text-right tabular-nums">{d.status === "cancelled" ? "-" : formatPaise(d.outstandingPaise)}</td>
        <td className="py-3 pr-3">
          <DueStatus d={d} moneyBack={c.moneyBack} />
        </td>
        <td className="py-3">
          {canEdit && open && (
            <div className="flex flex-wrap justify-end gap-2">
              {d.link ? (
                <>
                  <CopyButton text={d.link.url} label="Copy pay link" variant="secondary" />
                  <Button variant="secondary" disabled={pending} onClick={() => run(() => checkLink(d.link!.id))}>
                    Check
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={pending}
                    onClick={() => run(() => cancelLink(d.link!.id), "Cancel this Razorpay link? The client will no longer be able to pay through it.")}
                  >
                    Cancel link
                  </Button>
                </>
              ) : (
                !c.closed && (
                  <Button
                    variant="secondary"
                    disabled={pending || !razorpayReady}
                    title={razorpayReady ? undefined : "Razorpay is not set up yet"}
                    onClick={() => run(() => createLinkForDue(d.id))}
                  >
                    Create link
                  </Button>
                )
              )}
              <Button variant="secondary" disabled={pending} onClick={onRecord}>
                {recording ? "Close" : "Record payment"}
              </Button>
              {c.closed && !d.link && (
                <Button variant="secondary" disabled={pending} onClick={() => run(() => cancelDue(d.id), "Cancel this due? It will no longer count as owed.")}>
                  Cancel due
                </Button>
              )}
            </div>
          )}
        </td>
      </tr>
      {recording && (
        <tr>
          <td colSpan={6} className="pb-4">
            <ManualPaymentForm clientId={clientId} due={d} today={today} onDone={onRecorded} />
          </td>
        </tr>
      )}
    </>
  );
}

function ManualPaymentForm({
  clientId,
  due,
  today,
  onDone,
}: {
  clientId: string;
  due: PanelContract["dues"][number];
  today: string;
  onDone: (r: ActionResult) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("screenshot");
    setMessage(null);
    start(async () => {
      let screenshotDocumentId: string | null = null;
      if (file instanceof File && file.size > 0) {
        const check = checkUploadRequest({ size: file.size, type: file.type });
        if (!check.ok) return setErrors({ screenshot: check.error });
        const begun = await beginStaffUpload({ clientId, type: "payment_screenshot", mimeType: file.type, size: file.size });
        if (!begun.ok) return setErrors({ screenshot: begun.message });
        const { error } = await createClient().storage.from(FILES_BUCKET).uploadToSignedUrl(begun.target.path, begun.target.token, file, { contentType: file.type });
        if (error) return setErrors({ screenshot: "The upload failed. Please try again." });
        const done = await finishStaffUpload({ clientId, businessId: null, type: "payment_screenshot", path: begun.target.path, originalName: file.name });
        if (!done.ok || !done.documentId) return setErrors({ screenshot: done.message ?? "The upload failed." });
        screenshotDocumentId = done.documentId;
      }
      const r = await recordManualPayment({
        dueId: due.id,
        amount: String(form.get("amount") ?? ""),
        paidOn: String(form.get("paidOn") ?? ""),
        method: String(form.get("method") ?? "") as "upi",
        reference: String(form.get("reference") ?? ""),
        screenshotDocumentId,
        sendReceipt: form.get("sendReceipt") === "on",
      });
      setErrors(r.errors ?? {});
      if (r.errors) setMessage(r.message ?? null);
      else onDone(r);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl bg-stone-50 p-4 ring-1 ring-stone-200">
      <p className="text-sm text-stone-600">
        Record a payment received directly for due {due.number}.{due.link ? " The open Razorpay link will be cancelled first, so the client cannot pay twice." : ""}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (Rs.)" name="amount" error={errors.amount} required hint={`Left on this due: ${formatPaise(due.outstandingPaise)}`}>
          <Input name="amount" inputMode="decimal" defaultValue={rupees(due.outstandingPaise)} error={errors.amount} />
        </Field>
        <Field label="Date paid" name="paidOn" error={errors.paidOn} required>
          <Input name="paidOn" type="date" max={today} defaultValue={today} error={errors.paidOn} />
        </Field>
        <Field label="Method" name="method" error={errors.method} required>
          <Select name="method" defaultValue="upi" error={errors.method}>
            <option value="upi">UPI</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="cheque">Cheque</option>
            <option value="cash">Cash</option>
            <option value="other">Other</option>
          </Select>
        </Field>
        <Field label="UTR / reference" name="reference" error={errors.reference} hint="Not needed for cash.">
          <Input name="reference" autoComplete="off" error={errors.reference} />
        </Field>
        <Field label="Screenshot (optional)" name="screenshot" error={errors.screenshot} hint="PDF, JPG or PNG up to 10 MB.">
          <input id="screenshot" name="screenshot" type="file" accept={ACCEPT_ATTRIBUTE} className="block w-full text-sm" />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" name="sendReceipt" defaultChecked className="size-4 accent-brand-700" /> Email the receipt to the client
        </label>
      </div>
      {message && <Notice tone="red">{message}</Notice>}
      <Button type="submit" disabled={pending}>
        {pending ? "Recording…" : "Record payment"}
      </Button>
    </form>
  );
}

function ReverseForm({ pending, onCancel, onSubmit }: { pending: boolean; onCancel: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
      <Input name="reason" placeholder="Reason, e.g. entered twice" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button variant="secondary" disabled={pending || reason.trim().length < 5} onClick={() => onSubmit(reason)}>
        Reverse payment
      </Button>
      <Button variant="ghost" onClick={onCancel}>
        Keep
      </Button>
    </div>
  );
}

function RefundForm({ contractId, maxPaise, today, onDone }: { contractId: string; maxPaise: number; today: string; onDone: (r: ActionResult) => void }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    start(async () => {
      const r = await recordRefund({
        contractId,
        amount: String(f.get("amount") ?? ""),
        refundedOn: String(f.get("refundedOn") ?? ""),
        reason: String(f.get("reason") ?? ""),
        reference: String(f.get("reference") ?? ""),
      });
      setErrors(r.errors ?? {});
      if (!r.errors) onDone(r);
    });
  }
  return (
    <form onSubmit={submit} className="mt-3 space-y-4 rounded-xl bg-stone-50 p-4 ring-1 ring-stone-200">
      <p className="text-sm text-stone-600">Make the refund in the Razorpay dashboard or by bank transfer first. The portal only records it; it cannot send money.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (Rs.)" name="amount" error={errors.amount} required hint={`At most ${formatPaise(maxPaise)}`}>
          <Input name="amount" inputMode="decimal" error={errors.amount} />
        </Field>
        <Field label="Date refunded" name="refundedOn" error={errors.refundedOn} required>
          <Input name="refundedOn" type="date" max={today} defaultValue={today} error={errors.refundedOn} />
        </Field>
        <Field label="Reason" name="reason" error={errors.reason} required>
          <Input name="reason" error={errors.reason} />
        </Field>
        <Field label="Refund reference" name="reference" error={errors.reference} hint="Razorpay refund ID or bank UTR.">
          <Input name="reference" error={errors.reference} />
        </Field>
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Record refund"}
      </Button>
    </form>
  );
}

function PaymentsPageLink({ contractId, active }: { contractId: string; active: PanelContract["pageLink"] }) {
  const [created, setCreated] = useState<CreatedLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <section className="rounded-xl border border-dashed border-stone-300 p-4">
      <h3 className="text-sm font-semibold text-stone-900">Client payments page</h3>
      <p className="mt-1 text-sm text-stone-600">
        A private page where the client sees their dues, pays, and downloads receipts and the signed agreement.
        {active
          ? ` Current link works until ${formatDateIST(active.expiresAt)}${active.lastOpenedAt ? `, last opened ${formatDateTimeIST(active.lastOpenedAt)}` : ", not opened yet"}.`
          : ""}
      </p>
      {created && (
        <div className="mt-3 space-y-2 rounded-lg bg-brand-50 p-3 text-sm ring-1 ring-brand-200">
          <p className="break-all font-mono text-xs">{created.url}</p>
          <p className="text-stone-600">Shown once. Works until {created.expiresOn}.</p>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={created.url} label="Copy link" />
            <CopyButton text={created.message} label="Copy WhatsApp message" />
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => {
            if (active && !confirm("Create a new link? The current one will stop working.")) return;
            setError(null);
            start(async () => {
              const r = await createPaymentsPageLink(contractId);
              if (r.ok) setCreated(r.link);
              else setError(r.message);
            });
          }}
        >
          {active ? "Create a new link" : "Create link"}
        </Button>
        {active && (
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => {
              if (!confirm("Cancel this link?")) return;
              start(async () => {
                const r = await cancelPaymentsPageLink(contractId);
                if (!r.ok) setError(r.message ?? "Could not cancel.");
                setCreated(null);
              });
            }}
          >
            Cancel link
          </Button>
        )}
      </div>
    </section>
  );
}
