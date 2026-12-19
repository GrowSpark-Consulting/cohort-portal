import { AgreementView } from "@/components/agreement-view";
import type { ResolvedLink } from "@/lib/client-link";
import { contractForLink, isAcceptedStatus, maskEmail } from "@/lib/contracts/client-agreement";
import { renderContract, validApproval } from "@/lib/contracts/load";
import { acceptanceStatements } from "@/lib/contracts/statements";
import { todayIST } from "@/lib/client-status";
import { formatDateIST, formatDateTimeIST } from "@/lib/format";
import { AcceptForm } from "./accept-form";
import { ClientPayments } from "./client-payments";
import { clientPayments } from "@/lib/payments/client-view";

export async function AgreementPage({ token, resolved, contactName }: { token: string; resolved: ResolvedLink; contactName: string }) {
  const b = await contractForLink(resolved);
  const firstName = resolved.client.full_name.split(/\s+/)[0];
  const pdfHref = `/d/${token}/agreement.pdf`;

  if (b?.acceptance && isAcceptedStatus(b.contract.status)) {
    const money = await clientPayments(b.contract.id);
    return (
      <>
        <p className="text-sm text-stone-500">Hi {firstName},</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Agreement accepted</h1>
        <p className="mt-2 text-stone-600">
          You accepted the agreement on {formatDateTimeIST(b.acceptance.accepted_at)}. A copy of the signed PDF has been emailed to you.
        </p>
        <div className="mt-8">
          <ClientPayments token={token} data={money} contactName={contactName} />
        </div>
      </>
    );
  }

  const rendered = b && b.contract.status === "sent" && validApproval(b) ? renderContract(b, todayIST()) : null;
  if (!b || !rendered || rendered.problems.length) {
    return (
      <>
        <h1 className="text-xl font-semibold">This agreement is being updated</h1>
        <p className="mt-2 text-stone-600">{contactName} will send you a new link once it is ready.</p>
      </>
    );
  }

  return (
    <>
      <p className="text-sm text-stone-500">Hi {firstName},</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Your agreement</h1>
      <p className="mt-2 text-stone-600">
        Please read the full agreement below. This link works until {formatDateIST(resolved.link.expires_at)}.
      </p>
      <a href={pdfHref} className="mt-3 inline-block text-sm font-medium text-brand-700 underline underline-offset-2">
        Download as PDF
      </a>

      <section className="mt-6 max-h-[60vh] overflow-y-auto rounded-xl border border-stone-200 bg-stone-50/60 p-4 sm:p-6" aria-label="Agreement text">
        <AgreementView blocks={rendered.blocks} dueLines={rendered.dueLines} duesTotal={rendered.duesTotal} />
      </section>

      <section className="mt-8 border-t border-stone-200 pt-8">
        <h2 className="text-lg font-semibold">Accept the agreement</h2>
        <AcceptForm
          token={token}
          statements={acceptanceStatements(b.contract.money_back)}
          emailHint={b.client.email ? maskEmail(b.client.email) : null}
          signerRole={b.business.signer_role}
          businessName={b.business.name}
        />
      </section>
    </>
  );
}

/** The client's payments page: dues, Pay now, receipts and the signed agreement. */
export async function PaymentsPage({ token, resolved, contactName }: { token: string; resolved: ResolvedLink; contactName: string }) {
  const b = await contractForLink(resolved);
  if (!b || !b.acceptance || !isAcceptedStatus(b.contract.status)) {
    return (
      <>
        <h1 className="text-xl font-semibold">This page is not available</h1>
        <p className="mt-2 text-stone-600">Please ask {contactName} for a new link.</p>
      </>
    );
  }
  const money = await clientPayments(b.contract.id);
  return (
    <>
      <p className="text-sm text-stone-500">Hi {resolved.client.full_name.split(/\s+/)[0]},</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Your payments</h1>
      <p className="mt-2 text-stone-600">
        {b.contract.program} for {b.business.name}. This link works until {formatDateIST(resolved.link.expires_at)}.
      </p>
      <div className="mt-6">
        <ClientPayments token={token} data={money} contactName={contactName} />
      </div>
    </>
  );
}
