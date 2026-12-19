/** Every fee arrangement becomes a list of dues: amount (whole paise) and due date. */

export type PlanType = "full" | "instalments" | "monthly" | "custom";
export type Due = { number: number; amountPaise: number; dueDate: string };

export const PLAN_LABELS: Record<PlanType, string> = {
  full: "Full payment",
  instalments: "Instalments",
  monthly: "Monthly",
  custom: "Custom",
};

/** Adds whole months to a YYYY-MM-DD date, keeping the day where possible (31 Jan + 1 = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Months a term covers, counting a part month as a month (1 Jan to 31 Dec = 12, 15 Jan to 14 Jul = 6). */
export function monthsBetween(start: string, end: string): number {
  let n = 1;
  while (addMonths(start, n) <= end && n < 600) n++;
  return n;
}

/** Splits an amount into n equal dues; leftover paise go on the first due. */
export function splitEqually(totalPaise: number, n: number): number[] {
  const base = Math.floor(totalPaise / n);
  const rest = totalPaise - base * n;
  return Array.from({ length: n }, (_, i) => (i === 0 ? base + rest : base));
}

export function generateDues(input: {
  plan: PlanType;
  startDate: string;
  endDate: string | null;
  finalAmountPaise: number | null;
  monthlyFeePaise: number | null;
  instalments: number;
}): Due[] {
  const { plan, startDate } = input;
  if (plan === "full") {
    return input.finalAmountPaise ? [{ number: 1, amountPaise: input.finalAmountPaise, dueDate: startDate }] : [];
  }
  if (plan === "instalments") {
    const n = Math.min(4, Math.max(2, input.instalments));
    if (!input.finalAmountPaise) return [];
    return splitEqually(input.finalAmountPaise, n).map((amountPaise, i) => ({
      number: i + 1,
      amountPaise,
      dueDate: addMonths(startDate, i),
    }));
  }
  if (plan === "monthly") {
    if (!input.monthlyFeePaise) return [];
    // A fixed term gets one due per month; open-ended gets the next 3 months.
    const count = input.endDate ? monthsBetween(startDate, input.endDate) : 3;
    return Array.from({ length: count }, (_, i) => ({
      number: i + 1,
      amountPaise: input.monthlyFeePaise!,
      dueDate: addMonths(startDate, i),
    }));
  }
  return [];
}

export function sumDues(dues: Array<{ amountPaise: number }>): number {
  return dues.reduce((s, d) => s + d.amountPaise, 0);
}

/** Tax in whole paise, rounded to the nearest paisa. Null rate = not applicable. */
export function taxPaise(totalPaise: number | null, taxRate: number | null): number {
  if (!totalPaise || !taxRate) return 0;
  return Math.round((totalPaise * taxRate) / 100);
}

export type DuesProblem = string;

/** Checks dues before a contract can be submitted. */
export function checkDues(input: {
  plan: PlanType;
  dues: Due[];
  finalAmountPaise: number | null;
  startDate: string | null;
}): DuesProblem[] {
  const problems: DuesProblem[] = [];
  if (input.dues.length === 0) problems.push("Add at least one due.");
  input.dues.forEach((d, i) => {
    if (!Number.isInteger(d.amountPaise) || d.amountPaise <= 0) problems.push(`Due ${i + 1} needs an amount.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.dueDate)) problems.push(`Due ${i + 1} needs a date.`);
  });
  if (input.plan === "instalments" && (input.dues.length < 2 || input.dues.length > 4)) {
    problems.push("Instalment plans have 2 to 4 dues.");
  }
  if (input.finalAmountPaise !== null && sumDues(input.dues) !== input.finalAmountPaise) {
    problems.push("The dues must add up to the final amount.");
  }
  return problems;
}
