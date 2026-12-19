import type { Metadata } from "next";
import { contactDetails, markOpened, primaryBusiness, resolveClientLink } from "@/lib/client-link";
import { formatDateIST, formatDateTimeIST } from "@/lib/format";
import { ClientShell } from "./client-shell";
import { DataNotice } from "./data-notice";
import { DetailsForm } from "./details-form";
import { UploadList } from "./upload-list";
import { AgreementPage } from "./agreement-page";

export const metadata: Metadata = {
  title: "Grow Spark Consulting",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function ClientLinkPage({ params }: PageProps<"/d/[token]">) {
  const { token } = await params;
  const [resolved, contact] = await Promise.all([resolveClientLink(token), contactDetails()]);

  if (!resolved) {
    // Show nothing about the client for an unknown, expired or cancelled link.
    return (
      <ClientShell>
        <h1 className="text-xl font-semibold">This link is no longer active</h1>
        <p className="mt-2 text-stone-600">
          It may have expired or been replaced by a newer link. Please ask {contact.name} to send you a new one.
        </p>
      </ClientShell>
    );
  }

  await markOpened(resolved);

  if (resolved.link.purpose === "agreement") {
    return (
      <ClientShell>
        <AgreementPage token={token} resolved={resolved} contactName={contact.name} />
      </ClientShell>
    );
  }
  if (resolved.link.purpose !== "details") {
    // Payment links arrive in step 3.
    return (
      <ClientShell>
        <h1 className="text-xl font-semibold">This page is not ready yet</h1>
        <p className="mt-2 text-stone-600">Please ask {contact.name} for help.</p>
      </ClientShell>
    );
  }

  const { client, link } = resolved;
  const firstName = client.full_name.split(/\s+/)[0];

  if (!client.data_consent_at) {
    return (
      <ClientShell>
        <p className="text-sm text-stone-500">Hi {firstName},</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Before we start</h1>
        <DataNotice token={token} contact={contact} />
      </ClientShell>
    );
  }

  const business = await primaryBusiness(client.id);

  return (
    <ClientShell>
      <p className="text-sm text-stone-500">Hi {firstName},</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Confirm your details</h1>
      <p className="mt-2 text-stone-600">
        Check what we have, correct anything that is wrong, and upload your documents. This link works until{" "}
        {formatDateIST(link.expires_at)}.
      </p>
      {client.details_submitted_at && (
        <p className="mt-4 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900 ring-1 ring-brand-200">
          You sent your details on {formatDateTimeIST(client.details_submitted_at)}. You can update them below and send again.
        </p>
      )}

      <section className="mt-8">
        <DetailsForm
          token={token}
          owner={{
            full_name: client.full_name,
            phone: client.phone ?? "",
            whatsapp: client.whatsapp ?? "",
            email: client.email ?? "",
            address: client.address ?? "",
          }}
          business={{
            name: business?.name ?? "",
            type: business?.type ?? "",
            type_other: business?.type_other ?? "",
            industry: business?.industry ?? "",
            address: business?.address ?? "",
            gstin: business?.gstin ?? "",
            website: business?.website ?? "",
            signer_role: business?.signer_role ?? "",
          }}
        />
      </section>

      <section className="mt-10 border-t border-stone-200 pt-8">
        <h2 className="text-lg font-semibold">Upload documents</h2>
        <p className="mt-1 text-sm text-stone-600">PDF, JPG or PNG, up to 10 MB each. A clear phone photo is fine.</p>
        <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <strong>Please do not upload Aadhaar.</strong> We only need your PAN card for identity.
        </p>
        <UploadList token={token} initialBusinessType={business?.type ?? null} />
      </section>
    </ClientShell>
  );
}
