import { formatDateIST, formatPaise } from "@/lib/format";
import type { ClientPaymentsData } from "@/lib/payments/client-view";
import { METHOD_LABELS } from "@/lib/payments/method-labels";

/** Dues with Pay now buttons, receipts and the signed agreement, for the client's phone. */
export function ClientPayments({ token, data, contactName }: { token: string; data: ClientPaymentsData; contactName: string }) {
  const { money } = data;
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-stone-50 p-4 ring-1 ring-stone-200">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Paid</p>
          <p className="mt-1 text-lg font-semibold">{formatPaise(money.paidPaise)}</p>
        </div>
        <div className={`rounded-xl p-4 ring-1 ${money.overduePaise > 0 ? "bg-red-50 ring-red-200" : "bg-stone-50 ring-stone-200"}`}>
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">Still to pay</p>
          <p className="mt-1 text-lg font-semibold">{formatPaise(money.outstandingPaise)}</p>
        </div>
      </div>

      <section>
        <h2 className="text-lg font-semibold">Your dues</h2>
        <ul className="mt-3 space-y-3">
          {data.dues.map((d) => (
            <li key={d.id} className="rounded-xl border border-stone-200 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">
                    {formatPaise(d.amountPaise)} <span className="font-normal text-stone-500">· due {formatDateIST(d.dueDate)}</span>
                  </p>
                  <p className="mt-0.5 text-sm">
                    {d.status === "cancelled" ? (
                      <span className="text-stone-500">Cancelled</span>
                    ) : d.outstandingPaise === 0 ? (
                      <span className="text-brand-800">Paid{d.settledOn ? ` on ${formatDateIST(d.settledOn)}` : ""}</span>
                    ) : d.overdueDays > 0 ? (
                      <span className="text-red-700">
                        Overdue by {d.overdueDays} {d.overdueDays === 1 ? "day" : "days"}
                        {d.paidPaise > 0 ? ` · ${formatPaise(d.outstandingPaise)} left` : ""}
                      </span>
                    ) : (
                      <span className="text-stone-600">{d.paidPaise > 0 ? `${formatPaise(d.outstandingPaise)} left to pay` : "Not paid yet"}</span>
                    )}
                  </p>
                </div>
                <span className="text-xs text-stone-400">#{d.number}</span>
              </div>
              {d.payUrl && (
                <a
                  href={d.payUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 flex h-11 items-center justify-center rounded-xl bg-brand-700 font-semibold text-white hover:bg-brand-800"
                >
                  Pay {formatPaise(d.outstandingPaise)} now
                </a>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-stone-500">
          Payment opens on Razorpay&apos;s secure page. If a due has no Pay button yet, {contactName} will send the link when it is due. Paying by UPI or
          bank transfer directly? Send the reference to {contactName} and it will be recorded.
        </p>
      </section>

      {data.receipts.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold">Receipts</h2>
          <ul className="mt-3 divide-y divide-stone-100 rounded-xl border border-stone-200">
            {data.receipts.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <p className={r.reversed ? "text-stone-400 line-through" : "font-medium"}>{formatPaise(r.amountPaise)}</p>
                  <p className="text-stone-500">
                    {formatDateIST(r.paidAt)} · {METHOD_LABELS[r.method] ?? r.method}
                    {r.reversed ? " · reversed" : ""}
                  </p>
                </div>
                <a href={`/d/${token}/receipts/${r.id}`} className="font-medium text-brand-700 underline underline-offset-2">
                  {r.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="text-lg font-semibold">Your agreement</h2>
        <a href={`/d/${token}/agreement.pdf`} className="mt-2 inline-block font-medium text-brand-700 underline underline-offset-2">
          Download the signed agreement (PDF)
        </a>
      </section>
    </div>
  );
}
