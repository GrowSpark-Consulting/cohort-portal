"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertStaff, AuthError } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { emailSchema, fieldErrors, formString, gstinSchema, phoneSchema } from "@/lib/validation";
import type { FormState } from "../clients/actions";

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
    if (e instanceof AuthError) return { message: e.message };
    console.error(e);
    return { message: "Something went wrong. Please try again." };
  }
}
