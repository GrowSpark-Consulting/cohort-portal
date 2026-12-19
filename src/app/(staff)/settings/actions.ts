"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertStaff, AuthError } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { emailSchema, fieldErrors, formString, gstinSchema, phoneSchema } from "@/lib/validation";
import { templatePublishProblems } from "@/lib/agreement/check";
import type { FormState } from "../clients/actions";

function failure(e: unknown): FormState {
  if (e instanceof AuthError) return { message: e.message };
  console.error(e);
  return { message: "Something went wrong. Please try again." };
}

const schema = z.object({
  legal_name: z.string().trim().min(2, "Enter the legal name.").max(300),
  address: z.string().trim().max(1000).transform((v) => v || null),
  email: emailSchema,
  phone: phoneSchema,
  gstin: gstinSchema,
});

export async function saveBusinessSettings(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    await assertStaff("admin");
    const parsed = schema.safeParse({
      legal_name: formString(form, "legal_name"),
      address: formString(form, "address"),
      email: formString(form, "email"),
      phone: formString(form, "phone"),
      gstin: formString(form, "gstin"),
    });
    if (!parsed.success) return { errors: fieldErrors(parsed.error) };
    const db = await createClient();
    const { error } = await db.from("business_settings").update(parsed.data).eq("id", true);
    if (error) throw error;
    revalidatePath("/settings");
    return { ok: true, message: "Saved." };
  } catch (e) {
    return failure(e);
  }
}

export async function addProgram(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    await assertStaff("admin");
    const name = formString(form, "name").trim();
    const kind = formString(form, "kind");
    if (name.length < 2) return { errors: { name: "Enter a program name." } };
    if (kind !== "cohort" && kind !== "consulting") return { errors: { kind: "Choose a type." } };
    const db = await createClient();
    const { error } = await db.from("programs").insert({ name, kind });
    if (error) return { errors: { name: error.code === "23505" ? "A program with this name exists." : "Could not add the program." } };
    revalidatePath("/settings");
    return { ok: true, message: "Program added." };
  } catch (e) {
    return failure(e);
  }
}

export async function setProgramActive(id: string, active: boolean): Promise<void> {
  await assertStaff("admin");
  const db = await createClient();
  await db.from("programs").update({ active }).eq("id", id);
  revalidatePath("/settings");
}

/** Starts a new draft version of a template, copied from its latest version. */
export async function newTemplateVersion(name: string): Promise<void> {
  const staff = await assertStaff("admin");
  if (!/^[a-z0-9-]{2,40}$/.test(name)) throw new Error("Invalid template name");
  const db = await createClient();
  const { data: latest } = await db
    .from("templates")
    .select("id, version, body, published_at")
    .eq("name", name)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest && !latest.published_at) redirect(`/settings/templates/${latest.id}`);
  const { data, error } = await db
    .from("templates")
    .insert({ name, version: (latest?.version ?? 0) + 1, body: latest?.body ?? "# Agreement\n\n{{dues_table}}\n", created_by: staff.id })
    .select("id")
    .single();
  if (error || !data) throw error ?? new Error("insert failed");
  redirect(`/settings/templates/${data.id}`);
}

export async function saveTemplateDraft(id: string, _prev: FormState, form: FormData): Promise<FormState> {
  try {
    await assertStaff("admin");
    const body = formString(form, "body");
    if (body.trim().length < 20) return { message: "The template is empty." };
    const db = await createClient();
    const { error } = await db.from("templates").update({ body }).eq("id", id).is("published_at", null);
    if (error) return { message: "This version is published and cannot be changed. Start a new version." };
    revalidatePath(`/settings/templates/${id}`);
    const problems = templatePublishProblems(body);
    return { ok: true, message: problems.length ? `Saved. ${problems.length} thing(s) to fix before publishing.` : "Saved. Ready to publish." };
  } catch (e) {
    return failure(e);
  }
}

export async function publishTemplate(id: string): Promise<FormState> {
  try {
    await assertStaff("admin");
    const db = await createClient();
    const { data: t } = await db.from("templates").select("body, published_at").eq("id", id).single();
    if (!t) return { message: "Unknown template." };
    if (t.published_at) return { ok: true, message: "Already published." };
    const problems = templatePublishProblems(t.body as string);
    if (problems.length) return { message: `Fix these first: ${problems.join(" ")}` };
    const { error } = await db.from("templates").update({ published_at: new Date().toISOString() }).eq("id", id);
    if (error) throw error;
    revalidatePath("/settings");
    revalidatePath(`/settings/templates/${id}`);
    return { ok: true, message: "Published. New contracts can use this version." };
  } catch (e) {
    return failure(e);
  }
}
