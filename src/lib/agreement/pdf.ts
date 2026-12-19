import "server-only";
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import type { Block, DueLine, Run } from "./render";

/**
 * Lays the agreement out as an A4 PDF. Standard PDF fonts cannot show the rupee
 * sign, so amounts appear as "Rs.".
 */

export type AcceptanceRecord = {
  typedName: string;
  signerRole: string | null;
  statements: string[];
  otpVerifiedAt: string;
  acceptedAt: string;
  ip: string | null;
  userAgent: string | null;
  templateLabel: string;
  approvedBy: string;
  approvedAt: string;
  termsHash: string;
};

export type PdfInput = {
  title: string;
  reference: string;
  blocks: Block[];
  dueLines: DueLine[];
  duesTotal: string;
  /** Present on the signed copy; absent on review copies, which are marked as such. */
  acceptance?: AcceptanceRecord;
};

const PAGE = { width: 595.28, height: 841.89, margin: 56 };
const INK = rgb(0.11, 0.1, 0.09);
const MUTED = rgb(0.45, 0.43, 0.41);
const LINE = rgb(0.85, 0.84, 0.82);
const BRAND = rgb(0.075, 0.416, 0.263);

const WIN_ANSI_EXTRA = "‘’“”–—•…€™";
export function pdfSafe(text: string): string {
  return text
    .replace(/₹\s?/g, "Rs. ")
    .replace(/[\u00A0\u2009\u202F]/g, " ")
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, (ch) => (WIN_ANSI_EXTRA.includes(ch) ? ch : "?"));
}

class Writer {
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];
  constructor(
    private doc: PDFDocument,
    private regular: PDFFont,
    private bold: PDFFont,
    private banner: string | null,
  ) {
    this.newPage();
  }

  newPage() {
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.pages.push(this.page);
    this.y = PAGE.height - PAGE.margin;
    if (this.banner) {
      this.page.drawRectangle({ x: 0, y: PAGE.height - 26, width: PAGE.width, height: 26, color: rgb(1, 0.97, 0.89) });
      this.page.drawText(this.banner, { x: PAGE.margin, y: PAGE.height - 17, size: 9, font: this.bold, color: rgb(0.57, 0.33, 0.04) });
      this.y -= 10;
    }
  }

  ensure(height: number) {
    if (this.y - height < PAGE.margin + 20) this.newPage();
  }

  /** Writes runs with word wrap. Returns nothing; advances y. */
  runs(runs: Run[], opts: { size: number; leading: number; x?: number; width?: number; color?: typeof INK; forceBold?: boolean }) {
    const x0 = opts.x ?? PAGE.margin;
    const maxWidth = opts.width ?? PAGE.width - PAGE.margin - x0;
    type Word = { text: string; font: PDFFont; width: number; space: number };
    const words: Word[] = [];
    for (const run of runs) {
      const font = run.bold || opts.forceBold ? this.bold : this.regular;
      const parts = pdfSafe(run.text).split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          if (words.length) words[words.length - 1].space = font.widthOfTextAtSize(" ", opts.size);
          continue;
        }
        words.push({ text: part, font, width: font.widthOfTextAtSize(part, opts.size), space: 0 });
      }
    }
    let line: Word[] = [];
    let lineWidth = 0;
    const flush = () => {
      this.ensure(opts.leading);
      let x = x0;
      for (const w of line) {
        this.page.drawText(w.text, { x, y: this.y - opts.size, size: opts.size, font: w.font, color: opts.color ?? INK });
        x += w.width + w.space;
      }
      this.y -= opts.leading;
      line = [];
      lineWidth = 0;
    };
    for (const w of words) {
      const prevSpace = line.length ? line[line.length - 1].space : 0;
      if (line.length && lineWidth + prevSpace + w.width > maxWidth) flush();
      lineWidth += (line.length ? line[line.length - 1].space : 0) + w.width;
      line.push(w);
    }
    if (line.length) flush();
  }

  gap(h: number) {
    this.y -= h;
  }

  rule() {
    this.ensure(8);
    this.page.drawLine({
      start: { x: PAGE.margin, y: this.y },
      end: { x: PAGE.width - PAGE.margin, y: this.y },
      thickness: 0.6,
      color: LINE,
    });
    this.y -= 8;
  }

  table(dues: DueLine[], total: string) {
    const cols = [PAGE.margin, PAGE.margin + 60, PAGE.width - PAGE.margin - 120];
    const row = (cells: string[], font: PDFFont, color = INK) => {
      this.ensure(18);
      cells.forEach((c, i) => {
        const text = pdfSafe(c);
        const x = i === 2 ? PAGE.width - PAGE.margin - font.widthOfTextAtSize(text, 10) : cols[i];
        this.page.drawText(text, { x, y: this.y - 12, size: 10, font, color });
      });
      this.y -= 18;
      this.page.drawLine({ start: { x: PAGE.margin, y: this.y + 3 }, end: { x: PAGE.width - PAGE.margin, y: this.y + 3 }, thickness: 0.5, color: LINE });
    };
    row(["No.", "Due date", "Amount"], this.bold, MUTED);
    for (const d of dues) row([String(d.number), d.dueDate, d.amount], this.regular);
    row(["", "Total", total], this.bold);
    this.gap(6);
  }
}

export async function renderAgreementPdf(input: PdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(input.title));
  doc.setProducer("Grow Spark client portal");
  doc.setCreator("Grow Spark client portal");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const w = new Writer(doc, regular, bold, input.acceptance ? null : "FOR REVIEW - NOT YET ACCEPTED");

  for (const block of input.blocks) {
    switch (block.kind) {
      case "heading": {
        const size = block.level === 1 ? 17 : block.level === 2 ? 13 : 11.5;
        w.gap(block.level === 1 ? 0 : 8);
        w.ensure(size * 3);
        w.runs(block.runs, { size, leading: size * 1.35, forceBold: true, color: block.level === 1 ? BRAND : INK });
        w.gap(4);
        break;
      }
      case "paragraph":
        w.runs(block.runs, { size: 10.5, leading: 15 });
        w.gap(7);
        break;
      case "bullets":
        for (const item of block.items) {
          w.ensure(15);
          w.page.drawText("•", { x: PAGE.margin + 4, y: w.y - 10.5, size: 10.5, font: regular, color: INK });
          w.runs(item, { size: 10.5, leading: 15, x: PAGE.margin + 18 });
          w.gap(3);
        }
        w.gap(4);
        break;
      case "dues_table":
        w.table(input.dueLines, input.duesTotal);
        break;
    }
  }

  if (input.acceptance) {
    const a = input.acceptance;
    w.newPage();
    w.runs([{ text: "Acceptance record", bold: true }], { size: 17, leading: 24, color: BRAND });
    w.runs([{ text: "This page records how the agreement above was accepted. It forms part of the agreement.", bold: false }], {
      size: 10,
      leading: 14,
      color: MUTED,
    });
    w.gap(10);
    const field = (label: string, value: string) => {
      w.runs([{ text: label, bold: true }], { size: 9, leading: 13, color: MUTED });
      w.runs([{ text: value || "-", bold: false }], { size: 10.5, leading: 15 });
      w.gap(6);
    };
    field("Name typed by the client", a.typedName);
    field("Signer's role in the business", a.signerRole ?? "-");
    field("Accepted at (IST)", a.acceptedAt);
    field("Email one-time code verified at (IST)", a.otpVerifiedAt);
    field("IP address", a.ip ?? "-");
    field("Browser", a.userAgent ?? "-");
    field("Agreement template", a.templateLabel);
    field("Approved for Grow Spark by", `${a.approvedBy}, ${a.approvedAt}`);
    field("Terms fingerprint (SHA-256)", a.termsHash);
    w.rule();
    w.runs([{ text: "Statements the client ticked", bold: true }], { size: 11.5, leading: 17 });
    for (const s of a.statements) {
      w.runs([{ text: `[x] ${s}`, bold: false }], { size: 10.5, leading: 15 });
      w.gap(3);
    }
  }

  const total = w.pages.length;
  w.pages.forEach((p, i) => {
    const text = pdfSafe(`${input.reference}  -  Page ${i + 1} of ${total}`);
    p.drawText(text, { x: PAGE.margin, y: 30, size: 8, font: regular, color: MUTED });
  });

  return doc.save({ useObjectStreams: false });
}
