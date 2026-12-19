import { z } from "zod";
import { BUSINESS_TYPES, type BusinessType } from "@/lib/records";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null);

/** Indian mobile or landline, with optional +91. Stored as entered, trimmed. */
export const phoneSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || /^\+?[0-9][0-9\s-]{7,16}[0-9]$/.test(v), "Enter a valid phone number.")
  .transform((v) => (v === "" ? null : v));

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address.")
  .transform((v) => (v === "" ? null : v));

/** 15 characters: state code, PAN, entity number, Z/check, checksum. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/;

export const gstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine((v) => v === "" || GSTIN_PATTERN.test(v), "A GSTIN has 15 characters, like 33ABCDE1234F1Z5.")
  .transform((v) => (v === "" ? null : v));

export const websiteSchema = z
  .string()
  .trim()
  .transform((v) => (v !== "" && !/^https?:\/\//i.test(v) ? `https://${v}` : v))
  .refine((v) => v === "" || z.url().safeParse(v).success, "Enter a valid website address.")
  .transform((v) => (v === "" ? null : v));

export const ownerSchema = z.object({
  full_name: z.string().trim().min(2, "Enter the full name.").max(200),
  phone: phoneSchema,
  whatsapp: phoneSchema,
  email: emailSchema,
  address: optionalText(1000),
});
export type OwnerInput = z.infer<typeof ownerSchema>;

const businessTypeSchema = z
  .string()
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .refine((v): v is BusinessType | null => v === null || v in BUSINESS_TYPES, "Choose a business type.");

export const businessSchema = z
  .object({
    name: z.string().trim().min(2, "Enter the business name.").max(300),
    type: businessTypeSchema,
    type_other: optionalText(200),
    industry: optionalText(200),
    address: optionalText(1000),
    gstin: gstinSchema,
    website: websiteSchema,
    signer_role: optionalText(200),
  })
  .transform((b) => ({ ...b, type_other: b.type === "other" ? b.type_other : null }));
export type BusinessInput = z.infer<typeof businessSchema>;

/** What the client must provide on the details page before submitting. */
export const clientDetailsSchema = z.object({
  owner: ownerSchema.extend({
    phone: phoneSchema.refine((v) => v !== null, "Enter your phone number."),
    email: emailSchema.refine((v) => v !== null, "Enter your email address."),
    address: z.string().trim().min(5, "Enter your address.").max(1000),
  }),
  business: z
    .object({
      name: z.string().trim().min(2, "Enter the business name.").max(300),
      type: businessTypeSchema.refine((v) => v !== null, "Choose a business type."),
      type_other: optionalText(200),
      industry: z.string().trim().min(2, "Enter the industry.").max(200),
      address: z.string().trim().min(5, "Enter the business address.").max(1000),
      gstin: gstinSchema,
      website: websiteSchema,
      signer_role: z.string().trim().min(2, "Enter your role in the business.").max(200),
      signer_confirms: z.literal(true, "Confirm that you can sign for the business."),
    })
    .refine((b) => b.type !== "other" || (b.type_other ?? "").length > 0, {
      message: "Describe the business type.",
      path: ["type_other"],
    }),
});
export type ClientDetailsInput = z.infer<typeof clientDetailsSchema>;

/** Flattens zod issues into { "owner.email": "message" } for forms. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".");
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

export function formString(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
}
