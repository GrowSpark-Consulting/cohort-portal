const IST = "Asia/Kolkata";

const dateTimeFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const dateFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST,
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Times are stored in UTC and always shown in IST. */
export function formatDateTimeIST(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return `${dateTimeFormat.format(new Date(value))} IST`;
}

export function formatDateIST(value: string | Date | null | undefined): string {
  if (!value) return "—";
  // A plain date (YYYY-MM-DD) has no time zone: show it as written.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return dateFormat.format(new Date(`${value}T00:00:00+05:30`));
  }
  return dateFormat.format(new Date(value));
}

const rupeeFormat = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Money is stored as whole paise. */
export function formatPaise(paise: number | bigint | null | undefined): string {
  if (paise === null || paise === undefined) return "—";
  const p = BigInt(paise);
  const rupees = Number(p / 100n) + Number(p % 100n) / 100;
  return rupeeFormat.format(rupees);
}

/** Parses "1,20,000" or "120000.50" rupees into whole paise. Returns null if invalid. */
export function rupeesToPaise(input: string): bigint | null {
  const cleaned = input.replace(/[₹,\s]/g, "");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return BigInt(match[1]) * 100n + BigInt(fraction || "0");
}
