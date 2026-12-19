"use client";

import { useActionState, useState } from "react";
import { Button, Field, Input, Notice, Select, Textarea } from "@/components/ui";
import { BUSINESS_TYPES } from "@/lib/records";
import { submitDetails, type ClientFormState } from "./actions";

type Owner = { full_name: string; phone: string; whatsapp: string; email: string; address: string };
type Business = {
  name: string;
  type: string;
  type_other: string;
  industry: string;
  address: string;
  gstin: string;
  website: string;
  signer_role: string;
};

export function DetailsForm({ token, owner, business }: { token: string; owner: Owner; business: Business }) {
  const [state, action, pending] = useActionState<ClientFormState, FormData>(submitDetails.bind(null, token), {});
  const [type, setType] = useState(business.type);
  const e = state.errors ?? {};

  return (
    <form action={action} className="space-y-8" noValidate>
      {state.message && <Notice tone={state.ok ? "green" : "red"}>{state.message}</Notice>}

      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold">About you</legend>
        <Field label="Full name" name="owner.full_name" error={e["owner.full_name"]} required>
          <Input name="owner.full_name" defaultValue={owner.full_name} autoComplete="name" error={e["owner.full_name"]} />
        </Field>
        <Field label="Phone" name="owner.phone" error={e["owner.phone"]} required>
          <Input name="owner.phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={owner.phone} error={e["owner.phone"]} />
        </Field>
        <Field label="WhatsApp number" name="owner.whatsapp" error={e["owner.whatsapp"]} hint="Leave blank if it's the same as your phone.">
          <Input name="owner.whatsapp" type="tel" inputMode="tel" defaultValue={owner.whatsapp} error={e["owner.whatsapp"]} />
        </Field>
        <Field label="Email" name="owner.email" error={e["owner.email"]} required hint="Your agreement and receipts are sent here.">
          <Input name="owner.email" type="email" inputMode="email" autoComplete="email" defaultValue={owner.email} error={e["owner.email"]} />
        </Field>
        <Field label="Address" name="owner.address" error={e["owner.address"]} required>
          <Textarea name="owner.address" autoComplete="street-address" defaultValue={owner.address} error={e["owner.address"]} />
        </Field>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold">Your business</legend>
        <Field label="Business name" name="business.name" error={e["business.name"]} required>
          <Input name="business.name" autoComplete="organization" defaultValue={business.name} error={e["business.name"]} />
        </Field>
        <Field label="Business type" name="business.type" error={e["business.type"]} required>
          <Select name="business.type" value={type} onChange={(ev) => setType(ev.target.value)} error={e["business.type"]}>
            <option value="">Choose…</option>
            {Object.entries(BUSINESS_TYPES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {type === "other" && (
          <Field label="What type of business is it?" name="business.type_other" error={e["business.type_other"]} required>
            <Input name="business.type_other" defaultValue={business.type_other} error={e["business.type_other"]} />
          </Field>
        )}
        <Field label="Industry" name="business.industry" error={e["business.industry"]} required hint="For example: food manufacturing, retail, IT services.">
          <Input name="business.industry" defaultValue={business.industry} error={e["business.industry"]} />
        </Field>
        <Field label="Business address" name="business.address" error={e["business.address"]} required>
          <Textarea name="business.address" defaultValue={business.address} error={e["business.address"]} />
        </Field>
        <Field label="GSTIN" name="business.gstin" error={e["business.gstin"]} hint="Only if your business is GST registered.">
          <Input name="business.gstin" defaultValue={business.gstin} autoCapitalize="characters" className="uppercase" error={e["business.gstin"]} />
        </Field>
        <Field label="Website" name="business.website" error={e["business.website"]}>
          <Input name="business.website" inputMode="url" defaultValue={business.website} error={e["business.website"]} />
        </Field>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold">Signing for the business</legend>
        <Field label="Your role in the business" name="business.signer_role" error={e["business.signer_role"]} required hint="For example: Proprietor, Partner, Director.">
          <Input name="business.signer_role" defaultValue={business.signer_role} error={e["business.signer_role"]} />
        </Field>
        <label className="flex items-start gap-3 rounded-xl border border-stone-200 p-4 text-[15px]">
          <input
            type="checkbox"
            name="business.signer_confirms"
            className="mt-0.5 size-5 shrink-0 accent-brand-700"
            aria-describedby={e["business.signer_confirms"] ? "business.signer_confirms-error" : undefined}
          />
          <span>I confirm that I am authorised to sign agreements on behalf of this business.</span>
        </label>
        {e["business.signer_confirms"] && (
          <p id="business.signer_confirms-error" className="-mt-2 text-xs text-red-600">
            {e["business.signer_confirms"]}
          </p>
        )}
      </fieldset>

      <Button type="submit" className="w-full py-3 text-base" disabled={pending}>
        {pending ? "Sending…" : "Send my details"}
      </Button>
    </form>
  );
}
