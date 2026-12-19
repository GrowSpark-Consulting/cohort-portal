"use client";

import { useActionState } from "react";
import { Button, Field, Input, Notice, Select } from "@/components/ui";
import { addProgram } from "./actions";
import type { FormState } from "../clients/actions";

export function ProgramForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(addProgram, {});
  const e = state.errors ?? {};
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
      <Field label="New program" name="program-name" error={e.name}>
        <Input id="program-name" name="name" error={e.name} />
      </Field>
      <Field label="Type" name="program-kind" error={e.kind}>
        <Select id="program-kind" name="kind" defaultValue="consulting" error={e.kind}>
          <option value="cohort">Cohort</option>
          <option value="consulting">Consulting</option>
        </Select>
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>
        Add
      </Button>
      {state.message && (
        <div className="sm:col-span-3">
          <Notice tone={state.ok ? "green" : "red"}>{state.message}</Notice>
        </div>
      )}
    </form>
  );
}
