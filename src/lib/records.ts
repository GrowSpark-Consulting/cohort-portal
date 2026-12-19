// Labels and shapes shared by staff screens and the client details page.

export const BUSINESS_TYPES = {
  proprietorship: "Proprietorship",
  partnership: "Partnership",
  llp: "LLP",
  private_limited: "Private limited",
  other: "Other",
} as const;
export type BusinessType = keyof typeof BUSINESS_TYPES;

export const DOCUMENT_TYPES = {
  pan: "PAN card (owner)",
  gst_certificate: "GST certificate",
  udyam_certificate: "Udyam certificate",
  partnership_deed: "Partnership deed",
  incorporation_certificate: "Certificate of incorporation",
  signed_agreement: "Signed agreement (offline)",
  payment_screenshot: "Payment screenshot",
  other: "Other",
} as const;
export type DocumentType = keyof typeof DOCUMENT_TYPES;

/** Types a client may upload through their details link. */
export const CLIENT_UPLOAD_TYPES = [
  "pan",
  "gst_certificate",
  "udyam_certificate",
  "partnership_deed",
  "incorporation_certificate",
] as const satisfies readonly DocumentType[];

/** Which business document applies, by business type (spec: "where relevant"). */
export function relevantBusinessDocuments(type: BusinessType | null): DocumentType[] {
  const base: DocumentType[] = ["gst_certificate", "udyam_certificate"];
  if (type === "partnership") return [...base, "partnership_deed"];
  if (type === "llp" || type === "private_limited") return [...base, "incorporation_certificate"];
  return base;
}

export const CONTRACT_STATUSES = {
  draft: "Draft",
  awaiting_approval: "Awaiting approval",
  approved: "Approved",
  sent: "Sent",
  accepted: "Accepted",
  active: "Active",
  completed: "Completed",
  ended_early: "Ended early",
} as const;
export type ContractStatus = keyof typeof CONTRACT_STATUSES;

export type ClientRow = {
  id: string;
  full_name: string;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  data_consent_at: string | null;
  details_submitted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type BusinessRow = {
  id: string;
  client_id: string;
  name: string;
  type: BusinessType | null;
  type_other: string | null;
  industry: string | null;
  address: string | null;
  gstin: string | null;
  website: string | null;
  signer_role: string | null;
  signer_authority_confirmed_at: string | null;
  created_at: string;
};

export type DocumentRow = {
  id: string;
  client_id: string;
  business_id: string | null;
  type: DocumentType;
  original_name: string | null;
  mime_type: string;
  size_bytes: number;
  uploaded_by: string | null;
  access_link_id: string | null;
  verified_at: string | null;
  verified_by: string | null;
  created_at: string;
};

export type AccessLinkRow = {
  id: string;
  client_id: string;
  contract_id: string | null;
  purpose: "details" | "agreement" | "payments";
  expires_at: string;
  revoked_at: string | null;
  last_opened_at: string | null;
  created_at: string;
};

export type ActivityRow = {
  id: number;
  user_id: string | null;
  client_id: string | null;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
};
