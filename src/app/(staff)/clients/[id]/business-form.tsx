"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button, Field, Input, Notice, Select, Textarea } from "@/components/ui";
import { BUSINESS_TYPES, type BusinessRow } from "@/lib/records";
import { saveBusiness, type FormState } from "../actions";

export function BusinessForm({ clientId, business }: { clientId: string; business: BusinessRow | null }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    saveBusiness.bind(null, clientId, business?.id ?? null),
    {},
  );
  const [type, setType] = useState(business?.type ?? "");
  const e = state.errors ?? {};
  const k = business?.id ?? "new";
  const formRef = useRef<HTMLFormElement>(null);

  // After adding a new business, clear the form for the next one.
  useEffect(() => {
    if (!business && state.ok) formRef.current?.reset();
  }, [business, state]);

  return (
    <form ref={formRef} action={action} className="space-y-4">
      {state.message && <Notice tone={state.ok ? "green" : "red"}>{state.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Business name" name={`name-${k}`} error={e.name} required>
          <Input id={`name-${k}`} name="name" defaultValue={business?.name ?? ""} required error={e.name} />
        </Field>
        <Field label="Type" name={`type-${k}`} error={e.type}>
          <Select id={`type-${k}`} name="type" value={type} onChange={(ev) => setType(ev.target.value as typeof type)} error={e.type}>
            <option value="">Not known yet</option>
            {Object.entries(BUSINESS_TYPES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        {type === "other" && (
          <Field label="Describe the type" name={`type_other-${k}`} error={e.type_other}>
            <Input id={`type_other-${k}`} name="type_other" defaultValue={business?.type_other ?? ""} error={e.type_other} />
          </Field>
        )}
        <Field label="Industry" name={`industry-${k}`} error={e.industry}>
          <Input id={`industry-${k}`} name="industry" defaultValue={business?.industry ?? ""} error={e.industry} />
        </Field>
        <Field label="GSTIN" name={`gstin-${k}`} error={e.gstin} hint="If registered.">
          <Input id={`gstin-${k}`} name="gstin" defaultValue={business?.gstin ?? ""} error={e.gstin} className="uppercase" />
        </Field>
        <Field label="Website" name={`website-${k}`} error={e.website}>
          <Input id={`website-${k}`} name="website" defaultValue={business?.website ?? ""} error={e.website} />
        </Field>
        <Field label="Signer's role" name={`signer_role-${k}`} error={e.signer_role} hint="For example: Proprietor, Partner, Director.">
          <Input id={`signer_role-${k}`} name="signer_role" defaultValue={business?.signer_role ?? ""} error={e.signer_role} />
        </Field>
      </div>
      <Field label="Address" name={`address-${k}`} error={e.address}>
        <Textarea id={`address-${k}`} name="address" defaultValue={business?.address ?? ""} error={e.address} />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : business ? "Save business" : "Add business"}
      </Button>
    </form>
  );
}
