"use client";

import { useActionState } from "react";
import { Button, Field, Input, Notice, Textarea } from "@/components/ui";
import type { ClientRow } from "@/lib/records";
import { updateOwner, type FormState } from "../actions";

export function OwnerForm({ client }: { client: ClientRow }) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateOwner.bind(null, client.id), {});
  const e = state.errors ?? {};
  return (
    <form action={action} className="space-y-4">
      {state.message && <Notice tone={state.ok ? "green" : "red"}>{state.message}</Notice>}
      <Field label="Full name" name="full_name" error={e.full_name} required>
        <Input name="full_name" defaultValue={client.full_name} required error={e.full_name} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone" name="phone" error={e.phone}>
          <Input name="phone" type="tel" defaultValue={client.phone ?? ""} error={e.phone} />
        </Field>
        <Field label="WhatsApp" name="whatsapp" error={e.whatsapp}>
          <Input name="whatsapp" type="tel" defaultValue={client.whatsapp ?? ""} error={e.whatsapp} />
        </Field>
      </div>
      <Field label="Email" name="email" error={e.email}>
        <Input name="email" type="email" defaultValue={client.email ?? ""} error={e.email} />
      </Field>
      <Field label="Address" name="address" error={e.address}>
        <Textarea name="address" defaultValue={client.address ?? ""} error={e.address} />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save owner details"}
      </Button>
    </form>
  );
}
