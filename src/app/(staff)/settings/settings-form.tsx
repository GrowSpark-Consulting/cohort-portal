"use client";

import { useActionState } from "react";
import { Button, Field, Input, Notice, Textarea } from "@/components/ui";
import { saveBusinessSettings } from "./actions";
import type { FormState } from "../clients/actions";

export type BusinessSettings = {
  legal_name: string;
  address: string | null;
  email: string | null;
  phone: string | null;
  gstin: string | null;
};

export function BusinessSettingsForm({ settings }: { settings: BusinessSettings }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveBusinessSettings, {});
  const e = state.errors ?? {};
  return (
    <form action={action} className="space-y-4">
      {state.message && <Notice tone={state.ok ? "green" : "red"}>{state.message}</Notice>}
      <Field label="Legal name" name="legal_name" error={e.legal_name} required>
        <Input name="legal_name" defaultValue={settings.legal_name} required error={e.legal_name} />
      </Field>
      <Field label="Address" name="address" error={e.address}>
        <Textarea name="address" defaultValue={settings.address ?? ""} error={e.address} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Email" name="email" error={e.email}>
          <Input name="email" type="email" defaultValue={settings.email ?? ""} error={e.email} />
        </Field>
        <Field label="Phone" name="phone" error={e.phone}>
          <Input name="phone" type="tel" defaultValue={settings.phone ?? ""} error={e.phone} />
        </Field>
      </div>
      <Field label="GSTIN" name="gstin" error={e.gstin} hint="Leave blank if not registered.">
        <Input name="gstin" defaultValue={settings.gstin ?? ""} error={e.gstin} />
      </Field>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
