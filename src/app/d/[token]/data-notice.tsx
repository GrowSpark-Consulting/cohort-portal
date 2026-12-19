"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Notice } from "@/components/ui";
import { acceptDataNotice } from "./actions";

export function DataNotice({
  token,
  contact,
}: {
  token: string;
  contact: { name: string; email: string | null; phone: string | null };
}) {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function onAgree() {
    start(async () => {
      const r = await acceptDataNotice(token);
      if (!r.ok) setError(r.message ?? "Something went wrong.");
      else router.refresh();
    });
  }

  const contactLine = [contact.email, contact.phone].filter(Boolean).join(" or ");

  return (
    <div className="mt-4 space-y-5 text-[15px] leading-relaxed text-stone-700">
      <p>{contact.name} needs a few details from you to prepare your agreement. Here is what we collect and why.</p>

      <div>
        <h2 className="font-semibold text-stone-900">What we collect</h2>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>Your name, phone, WhatsApp, email and address.</li>
          <li>Your business name, type, industry, address, GSTIN and website.</li>
          <li>A copy of your PAN card, and your business registration documents (GST or Udyam certificate, and a partnership deed or incorporation certificate where relevant).</li>
          <li>Your role in the business, and your confirmation that you can sign for it.</li>
        </ul>
        <p className="mt-2">We do not collect Aadhaar.</p>
      </div>

      <div>
        <h2 className="font-semibold text-stone-900">How we use it</h2>
        <p className="mt-1">
          Only to prepare and record your agreement with us, to issue receipts, and to contact you about the program. Your
          documents are kept in private storage that only the Grow Spark team can open. We do not sell or share your data
          for marketing.
        </p>
      </div>

      <div>
        <h2 className="font-semibold text-stone-900">Questions or corrections</h2>
        <p className="mt-1">
          Contact {contact.name}
          {contactLine ? ` at ${contactLine}` : ""}. You can ask us to correct your details at any time.
        </p>
      </div>

      {error && <Notice tone="red">{error}</Notice>}

      <label className="flex items-start gap-3 rounded-xl border border-stone-200 p-4">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-brand-700"
        />
        <span>I have read this notice and agree to {contact.name} collecting and using my details as described.</span>
      </label>

      <Button type="button" className="w-full py-3 text-base" disabled={!agreed || pending} onClick={onAgree}>
        {pending ? "Please wait…" : "Agree and continue"}
      </Button>
    </div>
  );
}
