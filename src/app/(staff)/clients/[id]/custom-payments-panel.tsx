"use client";

import { useState, useTransition } from "react";
import { Badge, Button, Card, Field, Input, Notice, Select } from "@/components/ui";
import { CopyButton } from "@/components/copy-button";
import { formatDateIST, formatDateTimeIST, formatPaise } from "@/lib/format";
import {
  cancelCustomLink,
  checkCustomLink,
  createCustomLink,
  recordCustomRefund,
  reverseCustomPayment,
  type ActionResult,
} from "../../payments/custom-actions";

export type CustomLinkView = {
  id: string;
  purpose: string;
  amountPaise: number;
  url: string;
  status: "created" | "paid" | "cancelled" | "expired";
  expiresAt: string | null;
  createdAt: string;
  createdBy: string;
};

export type CustomPaymentView = {
  id: string;
  linkId: string;
  purpose: string;
  receipt: string;
  amountPaise: number;
  reference: string;
  paidAt: string;
  reversed: { at: string; reason: string } | null;
  refunds: Array<{ id: string; amountPaise: number; reason: string; reference: string | null; refundedAt: string; recordedBy: string }>;
};

const STATUS: Record<CustomLinkView["status"], { label: string; tone: "blue" | "green" | "neutral" | "amber" }> = {
  created: { label: "Waiting for payment", tone: "blue" },
  paid: { label: "Paid", tone: "green" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  expired: { label: "Expired", tone: "amber" },
};

export function CustomPaymentsPanel({
  clientId,
  links,
  payments,
  canEdit,
  razorpayReady,
  today,
}: {
  clientId: string;
  links: CustomLinkView[];
  payments: CustomPaymentView[];
  canEdit: boolean;
  razorpayReady: boolean;
  today: string;
}) {
  const [showForm, setShowForm] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [reversing, setReversing] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(action: () => Promise<ActionResult>, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setNote(null);
    start(async () => {
      const r = await action();
      setNote({ ok: r.ok, text: r.message ?? (r.ok ? "Done." : "Something went wrong.") });
    });
  }

  const open = links.filter((l) => l.status === "created");
  const closed = links.filter((l) => l.status !== "created");
  const received = payments.filter((p) => !p.reversed).reduce((t, p) => t + p.amountPaise, 0);
  const refunded = payments.reduce((t, p) => t + p.refunds.reduce((s, r) => s + r.amountPaise, 0), 0);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-stone-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-semibold">Custom payment links</h2>
          <p className="text-sm text-stone-500">Any amount, for anything outside an agreement: a workshop, an extra session, an event.</p>
        </div>
        {canEdit && (
          <Button
            variant={showForm ? "ghost" : "primary"}
            disabled={!razorpayReady}
            onClick={() => {
              setShowForm(!showForm);
              setCreated(null);
            }}
          >
            {showForm ? "Close" : "New payment link"}
          </Button>
        )}
      </div>

      <div className="space-y-6 px-5 py-5">
        {!razorpayReady && canEdit && <Notice tone="amber">Razorpay is not set up yet, so links cannot be created.</Notice>}

        {showForm && (
          <NewLinkForm
            clientId={clientId}
            onCreated={(r) => {
              setCreated(r.url ?? null);
              setShowForm(false);
              setNote({ ok: true, text: r.message ?? "Link created." });
            }}
          />
        )}

        {created && (
          <div className="fade-in space-y-2 rounded-xl bg-brand-50 p-4 text-sm ring-1 ring-brand-200">
            <p className="font-medium text-brand-900">Your link is ready</p>
            <p className="break-all font-mono text-xs">{created}</p>
            <CopyButton text={created} label="Copy link" />
          </div>
        )}

        {note && !created && <Notice tone={note.ok ? "green" : "red"}>{note.text}</Notice>}

        {(payments.length > 0 || links.length > 0) && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Mini label="Received" value={formatPaise(received)} />
            <Mini label="Refunded" value={formatPaise(refunded)} />
            <Mini label="Open links" value={String(open.length)} />
          </div>
        )}

        {links.length === 0 && !showForm && <p className="text-sm text-stone-500">No custom links yet.</p>}

        {open.length > 0 && (
          <section>
            <h3 className="text-sm font-semibold text-stone-900">Open links</h3>
            <ul className="mt-2 divide-y divide-stone-100 rounded-xl border border-stone-200">
              {open.map((l) => (
                <li key={l.id} className="flex flex-col gap-3 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {formatPaise(l.amountPaise)} <span className="font-normal text-stone-600">· {l.purpose}</span>
                    </p>
                    <p className="text-stone-500">
                      Created {formatDateTimeIST(l.createdAt)} by {l.createdBy}
                      {l.expiresAt ? ` · expires ${formatDateIST(l.expiresAt)}` : " · no expiry"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <CopyButton text={l.url} label="Copy link" />
                    <Button variant="secondary" className="px-3 py-1.5" disabled={pending} onClick={() => run(() => checkCustomLink(l.id))}>
                      Check
                    </Button>
                    {canEdit && (
                      <Button
                        variant="danger"
                        className="px-3 py-1.5"
                        disabled={pending}
                        onClick={() => run(() => cancelCustomLink(l.id), `Cancel the ${formatPaise(l.amountPaise)} link for ${l.purpose}? The client will no longer be able to pay it.`)}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {payments.length > 0 && (
          <section>
            <h3 className="text-sm font-semibold text-stone-900">Payments received</h3>
            <ul className="mt-2 divide-y divide-stone-100 rounded-xl border border-stone-200">
              {payments.map((p) => {
                const refundedHere = p.refunds.reduce((t, r) => t + r.amountPaise, 0);
                return (
                  <li key={p.id} className="px-4 py-3 text-sm">
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className={p.reversed ? "text-stone-400 line-through" : "font-medium"}>
                          {formatPaise(p.amountPaise)} <span className="font-normal text-stone-500">· {p.purpose}</span>
                        </p>
                        <p className="text-stone-500">
                          {formatDateIST(p.paidAt)} · Razorpay · {p.reference}
                        </p>
                        {p.reversed && (
                          <p className="text-red-700">
                            Reversed {formatDateTimeIST(p.reversed.at)}: {p.reversed.reason}
                          </p>
                        )}
                        {p.refunds.map((r) => (
                          <p key={r.id} className="text-stone-600">
                            Refunded {formatPaise(r.amountPaise)} on {formatDateIST(r.refundedAt)}: {r.reason}
                            {r.reference ? ` · ${r.reference}` : ""} · by {r.recordedBy}
                          </p>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <a href={`/api/payments/${p.id}/receipt`} target="_blank" className="font-medium text-brand-700 underline underline-offset-2">
                          {p.receipt}
                        </a>
                        {canEdit && !p.reversed && refundedHere < p.amountPaise && (
                          <button type="button" className="text-stone-700 hover:underline" onClick={() => setRefunding(refunding === p.id ? null : p.id)}>
                            Record refund
                          </button>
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
                            const r = await reverseCustomPayment(p.id, reason);
                            if (r.ok) setReversing(null);
                            return r.errors?.reason ? { ok: false, message: r.errors.reason } : r;
                          })
                        }
                      />
                    )}
                    {refunding === p.id && (
                      <RefundForm
                        paymentId={p.id}
                        maxPaise={p.amountPaise - refundedHere}
                        today={today}
                        onDone={(r) => {
                          setNote({ ok: r.ok, text: r.message ?? "" });
                          if (r.ok) setRefunding(null);
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {closed.filter((l) => l.status !== "paid").length > 0 && (
          <details className="group text-sm">
            <summary className="cursor-pointer text-stone-500 hover:text-stone-800">
              Cancelled and expired links ({closed.filter((l) => l.status !== "paid").length})
            </summary>
            <ul className="mt-2 space-y-1 text-stone-500">
              {closed
                .filter((l) => l.status !== "paid")
                .map((l) => (
                  <li key={l.id} className="flex items-center gap-2">
                    <Badge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</Badge>
                    {formatPaise(l.amountPaise)} · {l.purpose} · created {formatDateIST(l.createdAt)}
                  </li>
                ))}
            </ul>
          </details>
        )}
      </div>
    </Card>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-stone-50 px-4 py-3 ring-1 ring-stone-200">
      <p className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</p>
      <p className="mt-0.5 text-base font-semibold text-stone-900">{value}</p>
    </div>
  );
}

const PURPOSE_IDEAS = ["Workshop fee", "Extra 1:1 session", "Event ticket", "Advance payment"];

function NewLinkForm({ clientId, onCreated }: { clientId: string; onCreated: (r: ActionResult) => void }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [pending, start] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setMessage(null);
    start(async () => {
      const r = await createCustomLink({
        clientId,
        purpose,
        amount: String(f.get("amount") ?? ""),
        expiresInDays: String(f.get("expiresInDays") ?? "7"),
      });
      setErrors(r.errors ?? {});
      if (r.ok) onCreated(r);
      else setMessage(r.message ?? null);
    });
  }

  return (
    <form onSubmit={submit} className="fade-in space-y-4 rounded-xl bg-stone-50 p-4 ring-1 ring-stone-200">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What is it for?" name="purpose" error={errors.purpose} required hint="Shown to the client on the Razorpay page and on the receipt.">
          <Input name="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={200} placeholder="e.g. Pricing workshop, 12 March" error={errors.purpose} />
        </Field>
        <Field label="Amount (Rs.)" name="amount" error={errors.amount} required hint="The full amount; the client pays it in one go.">
          <Input name="amount" inputMode="decimal" placeholder="2500" error={errors.amount} />
        </Field>
        <Field label="Link expires" name="expiresInDays" error={errors.expiresInDays}>
          <Select name="expiresInDays" defaultValue="7" error={errors.expiresInDays}>
            <option value="1">In 1 day</option>
            <option value="3">In 3 days</option>
            <option value="7">In 7 days</option>
            <option value="15">In 15 days</option>
            <option value="30">In 30 days</option>
            <option value="0">Never</option>
          </Select>
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        {PURPOSE_IDEAS.map((p) => (
          <button
            key={p}
            type="button"
            className="rounded-full bg-white px-3 py-1 text-xs text-stone-600 ring-1 ring-stone-200 transition-colors hover:bg-brand-50 hover:text-brand-700"
            onClick={() => setPurpose(p)}
          >
            {p}
          </button>
        ))}
      </div>
      {message && <Notice tone="red">{message}</Notice>}
      <Button type="submit" disabled={pending}>
        {pending ? "Creating link…" : "Create link"}
      </Button>
    </form>
  );
}

function ReverseForm({ pending, onCancel, onSubmit }: { pending: boolean; onCancel: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
      <Input name="reason" placeholder="Reason, e.g. recorded by mistake" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button variant="secondary" disabled={pending || reason.trim().length < 5} onClick={() => onSubmit(reason)}>
        Reverse payment
      </Button>
      <Button variant="ghost" onClick={onCancel}>
        Keep
      </Button>
    </div>
  );
}

function RefundForm({ paymentId, maxPaise, today, onDone }: { paymentId: string; maxPaise: number; today: string; onDone: (r: ActionResult) => void }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setMessage(null);
    start(async () => {
      const r = await recordCustomRefund({
        paymentId,
        amount: String(f.get("amount") ?? ""),
        refundedOn: String(f.get("refundedOn") ?? ""),
        reason: String(f.get("reason") ?? ""),
        reference: String(f.get("reference") ?? ""),
      });
      setErrors(r.errors ?? {});
      if (r.errors) return;
      if (r.ok) onDone(r);
      else setMessage(r.message ?? null);
    });
  }
  return (
    <form onSubmit={submit} className="fade-in mt-3 space-y-4 rounded-xl bg-white p-4 ring-1 ring-stone-200">
      <p className="text-sm text-stone-600">Make the refund in the Razorpay dashboard first. The portal only records it; it cannot send money.</p>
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
        <Field label="Refund reference" name="reference" error={errors.reference} hint="Razorpay refund ID.">
          <Input name="reference" error={errors.reference} />
        </Field>
      </div>
      {message && <Notice tone="red">{message}</Notice>}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Record refund"}
      </Button>
    </form>
  );
}
