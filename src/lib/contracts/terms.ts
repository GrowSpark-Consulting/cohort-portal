import { createHash } from "node:crypto";

/** The terms Pragadheesh approves. Any change gives a different fingerprint. */
export type Terms = {
  businessId: string;
  templateId: string | null;
  program: string;
  startDate: string | null;
  endDate: string | null;
  planType: string;
  totalFeePaise: number | null;
  monthlyFeePaise: number | null;
  taxRate: number | null;
  moneyBack: boolean;
  scope: string | null;
  /** Signed on paper: changing this needs a fresh approval too. */
  acceptedOffline?: boolean;
  dues: Array<{ number: number; amountPaise: number; dueDate: string }>;
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value as object).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function termsHash(terms: Terms): string {
  const normalised: Terms = {
    ...terms,
    taxRate: terms.taxRate === null ? null : Number(terms.taxRate),
    scope: terms.scope?.trim() || null,
    acceptedOffline: terms.acceptedOffline ? true : undefined,
    dues: [...terms.dues]
      .sort((a, b) => a.number - b.number)
      .map((d) => ({ number: d.number, amountPaise: Number(d.amountPaise), dueDate: d.dueDate })),
  };
  return createHash("sha256").update(canonical(normalised)).digest("hex");
}
