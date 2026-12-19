/**
 * Agreement templates: plain text with a few markers.
 *
 *   # Heading / ## Heading / ### Heading
 *   - bullet
 *   **bold**
 *   {{placeholder}}            filled by the portal (see PLACEHOLDERS)
 *   {{dues_table}}             on its own line: the contract's dues table
 *   [[if money_back]]...[[/if]]       kept only when the flag is on
 *   [[if not money_back]]...[[/if]]   kept only when the flag is off
 *
 * Conditional blocks may sit inside a sentence and may be nested.
 */

export const PLACEHOLDERS = {
  agreement_date: "Agreement date",
  company_name: "Grow Spark's legal name",
  company_address: "Grow Spark's address",
  company_email: "Grow Spark's email",
  company_phone: "Grow Spark's phone",
  client_name: "Client's full name",
  client_address: "Client's address",
  client_email: "Client's email",
  client_phone: "Client's phone",
  client_whatsapp: "Client's WhatsApp",
  business_name: "Business name",
  business_type: "Business type",
  business_address: "Business address",
  business_gstin: "Business GSTIN",
  signer_role: "Signer's role",
  program_name: "Program name",
  duration: "Duration",
  start_date: "Start date",
  end_date: "End date",
  total_fee: "Total fee",
  monthly_fee: "Monthly fee",
  tax: "Tax",
  final_amount: "Final amount",
  instalment_count: "Number of dues",
  scope: "Scope of services",
  dues_table: "Dues table",
} as const;
export type Placeholder = keyof typeof PLACEHOLDERS;

export const FLAGS = {
  money_back: "Money-back commitment is on",
  fixed_fee: "The contract has a total fee",
  open_ended: "Open-ended monthly plan",
  instalments: "Paid in instalments",
  monthly: "Monthly plan",
  tax: "Tax applies",
} as const;
export type Flag = keyof typeof FLAGS;

export type Run = { text: string; bold: boolean };
export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; runs: Run[] }
  | { kind: "paragraph"; runs: Run[] }
  | { kind: "bullets"; items: Run[][] }
  | { kind: "dues_table" };

export type DueLine = { number: number; dueDate: string; amount: string };

export type RenderInput = {
  values: Record<Exclude<Placeholder, "dues_table">, string>;
  flags: Record<Flag, boolean>;
};

export type TemplateIssue = { message: string };

const IF_INNERMOST = /\[\[if (not )?([a-z_]+)\]\]((?:(?!\[\[if )(?!\[\[\/if\]\])[\s\S])*?)\[\[\/if\]\]/;

/** Checks a template's markers without rendering it for a contract. */
export function checkTemplate(body: string): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  for (const m of body.matchAll(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g)) {
    if (!(m[1] in PLACEHOLDERS)) issues.push({ message: `Unknown placeholder {{${m[1]}}}.` });
  }
  for (const m of body.matchAll(/\[\[if (?:not )?([a-z_]+)\]\]/g)) {
    if (!(m[1] in FLAGS)) issues.push({ message: `Unknown condition [[if ${m[1]}]].` });
  }
  let text = body;
  let guard = 0;
  while (IF_INNERMOST.test(text) && guard++ < 1000) text = text.replace(IF_INNERMOST, "");
  if (/\[\[(if|\/if)/.test(text)) issues.push({ message: "An [[if ...]] block is not closed with [[/if]], or the other way round." });
  if (!/\{\{\s*dues_table\s*\}\}/.test(body)) issues.push({ message: "The template has no {{dues_table}}." });
  return issues;
}

/** Applies [[if]] blocks. */
export function applyConditions(body: string, flags: Record<string, boolean>): string {
  let text = body;
  let guard = 0;
  while (guard++ < 1000) {
    const m = IF_INNERMOST.exec(text);
    if (!m) break;
    const keep = Boolean(flags[m[2]]) !== Boolean(m[1]);
    text = text.slice(0, m.index) + (keep ? m[3] : "") + text.slice(m.index + m[0].length);
  }
  return text;
}

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (whole, key: string) =>
    key === "dues_table" ? whole : (values[key] ?? whole),
  );
}

function runs(text: string): Run[] {
  const out: Run[] = [];
  const parts = text.split(/\*\*/);
  parts.forEach((p, i) => {
    if (p) out.push({ text: p, bold: i % 2 === 1 });
  });
  return out.length ? out : [{ text: "", bold: false }];
}

/** Renders a template for a contract into blocks shown on screen and in the PDF. */
export function renderAgreement(body: string, input: RenderInput): Block[] {
  const text = fill(applyConditions(body.replace(/\r\n/g, "\n"), input.flags), input.values);
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let bullets: string[] = [];

  const flushParagraph = () => {
    const joined = paragraph.join(" ").replace(/\s+/g, " ").trim();
    if (joined) blocks.push({ kind: "paragraph", runs: runs(joined) });
    paragraph = [];
  };
  const flushBullets = () => {
    if (bullets.length) blocks.push({ kind: "bullets", items: bullets.map((b) => runs(b)) });
    bullets = [];
  };

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (!line) {
      flushParagraph();
      flushBullets();
    } else if (heading) {
      flushParagraph();
      flushBullets();
      blocks.push({ kind: "heading", level: heading[1].length as 1 | 2 | 3, runs: runs(heading[2]) });
    } else if (/^\{\{\s*dues_table\s*\}\}$/.test(line)) {
      flushParagraph();
      flushBullets();
      blocks.push({ kind: "dues_table" });
    } else if (/^[-*]\s+/.test(line)) {
      flushParagraph();
      bullets.push(line.replace(/^[-*]\s+/, ""));
    } else {
      flushBullets();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushBullets();
  return blocks;
}

export function blocksToText(blocks: Block[]): string {
  const t = (r: Run[]) => r.map((x) => x.text).join("");
  return blocks
    .map((b) => {
      switch (b.kind) {
        case "heading":
        case "paragraph":
          return t(b.runs);
        case "bullets":
          return b.items.map((i) => `- ${t(i)}`).join("\n");
        case "dues_table":
          return "[dues table]";
      }
    })
    .join("\n\n");
}

/**
 * Words that would amount to a money-back promise. With the switch off, none of
 * these may appear anywhere in the agreement (spec: a leftover reference could
 * create a dispute). The one allowed sentence is the Section 6 replacement.
 */
const MONEY_BACK_WORDS = /money[\s-]*back|refund\s+guarantee|guaranteed\s+refund|full\s+refund/gi;
export const NO_MONEY_BACK_SENTENCE = "No money-back commitment applies to this agreement.";

export function findMoneyBackLeaks(text: string): string[] {
  const cleaned = text.split(NO_MONEY_BACK_SENTENCE).join(" ");
  const leaks: string[] = [];
  for (const m of cleaned.matchAll(MONEY_BACK_WORDS)) {
    const start = Math.max(0, (m.index ?? 0) - 40);
    leaks.push(`…${cleaned.slice(start, (m.index ?? 0) + m[0].length + 40).replace(/\s+/g, " ").trim()}…`);
  }
  return leaks;
}

/** Placeholders left unfilled after rendering (for example a typo in the template). */
export function unfilledPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g)].map((m) => m[1]))];
}
