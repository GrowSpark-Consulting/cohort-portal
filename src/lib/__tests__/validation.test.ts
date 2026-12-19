import { describe, expect, it } from "vitest";
import { businessSchema, clientDetailsSchema, fieldErrors, ownerSchema } from "@/lib/validation";
import { relevantBusinessDocuments } from "@/lib/records";

describe("owner details", () => {
  it("normalises optional fields to null", () => {
    const r = ownerSchema.parse({ full_name: " Asha Kumar ", phone: "", whatsapp: "", email: " Asha@Example.COM ", address: "" });
    expect(r).toEqual({ full_name: "Asha Kumar", phone: null, whatsapp: null, email: "asha@example.com", address: null });
  });

  it("rejects bad email and phone", () => {
    const r = ownerSchema.safeParse({ full_name: "Asha", phone: "12", whatsapp: "", email: "nope", address: "" });
    expect(r.success).toBe(false);
    if (!r.success) expect(Object.keys(fieldErrors(r.error)).sort()).toEqual(["email", "phone"]);
  });
});

describe("business details", () => {
  it("validates and upper-cases GSTIN", () => {
    const ok = businessSchema.parse({ name: "Spark Foods", type: "llp", gstin: "33abcde1234f1z5", website: "sparkfoods.in" });
    expect(ok.gstin).toBe("33ABCDE1234F1Z5");
    expect(ok.website).toBe("https://sparkfoods.in");
    expect(businessSchema.safeParse({ name: "Spark Foods", type: "", gstin: "123", website: "" }).success).toBe(false);
  });

  it("drops type_other unless the type is other", () => {
    expect(businessSchema.parse({ name: "Spark", type: "llp", type_other: "Trust", gstin: "", website: "" }).type_other).toBeNull();
  });

  it("lists the business documents that apply", () => {
    expect(relevantBusinessDocuments("partnership")).toContain("partnership_deed");
    expect(relevantBusinessDocuments("private_limited")).toContain("incorporation_certificate");
    expect(relevantBusinessDocuments("proprietorship")).not.toContain("partnership_deed");
  });
});

describe("client details page", () => {
  const valid = {
    owner: { full_name: "Asha Kumar", phone: "+91 98765 43210", whatsapp: "", email: "asha@example.com", address: "12 Gandhi Road, Chennai" },
    business: {
      name: "Spark Foods", type: "proprietorship", type_other: "", industry: "Food", address: "12 Gandhi Road, Chennai",
      gstin: "", website: "", signer_role: "Proprietor", signer_confirms: true,
    },
  };

  it("accepts complete details", () => {
    expect(clientDetailsSchema.safeParse(valid).success).toBe(true);
  });

  it("requires the signer to confirm their authority", () => {
    const r = clientDetailsSchema.safeParse({ ...valid, business: { ...valid.business, signer_confirms: false } });
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error)).toHaveProperty("business.signer_confirms");
  });

  it("requires a description for an 'other' business type", () => {
    const r = clientDetailsSchema.safeParse({ ...valid, business: { ...valid.business, type: "other" } });
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error)).toHaveProperty("business.type_other");
  });
});
