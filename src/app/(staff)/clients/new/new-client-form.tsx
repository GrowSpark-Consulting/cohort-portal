"use client";

import { useActionState } from "react";
import { Button, Field, Input, Notice, Textarea } from "@/components/ui";
import { createClientRecord, type FormState } from "../actions";

export function NewClientForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(createClientRecord, {});
  const e = state.errors ?? {};
  return (
    <form action={action} className="space-y-4">
      {state.message && <Notice tone="red">{state.message}</Notice>}
      <Field label="Owner's full name" name="full_name" error={e.full_name} required>
        <Input name="full_name" required error={e.full_name} autoComplete="off" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone" name="phone" error={e.phone}>
          <Input name="phone" type="tel" error={e.phone} placeholder="+91 98765 43210" />
        </Field>
        <Field label="WhatsApp" name="whatsapp" error={e.whatsapp} hint="Leave blank if same as phone.">
          <Input name="whatsapp" type="tel" error={e.whatsapp} />
        </Field>
      </div>
      <Field label="Email" name="email" error={e.email}>
        <Input name="email" type="email" error={e.email} />
      </Field>
      <Field label="Address" name="address" error={e.address}>
        <Textarea name="address" error={e.address} />
      </Field>
      <Field label="Business name" name="business_name" hint="Optional. You can add more businesses later.">
        <Input name="business_name" />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Add client"}
      </Button>
    </form>
  );
}
