import "server-only";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pdfSafe } from "@/lib/agreement/pdf";
import { formatDateIST, formatPaise } from "@/lib/format";
import { contractReference } from "@/lib/contracts/load";
import { balanceAfterPayment, receiptLabel, type DueInput, type PaymentInput } from "./summary";

export { METHOD_LABELS } from "./method-labels";
import { METHOD_LABELS } from "./method-labels";

export type ReceiptData = {
  /** A payment on a contract due, or one made through a custom link. */
  kind: "contract" | "custom";
  /** What a custom payment was for. */
  purpose: string | null;
  receiptNo: string;
  company: { legal_name: string; address: string | null; email: string | null; phone: string | null; gstin: string | null };
  clientName: string;
  clientId: string;
  clientEmail: string | null;
  businessName: string;
  contractRef: string;
  contractId: string;
  program: string;
  dueNumber: number;
  dueDate: string;
  amountPaise: number;
  method: string;
  reference: string | null;
  paidAt: string;
  totalPaise: number;
  balancePaise: number;
  reversed: { at: string; reason: string } | null;
};

type PaymentRow = PaymentInput & {
  method: string;
  reference: string | null;
  receipt_number: number | null;
  reversal_reason: string | null;
};

/** Everything a receipt shows, from the payment ID. Works with RLS (staff) or the admin client. */
export async function loadReceipt(db: SupabaseClient, paymentId: string): Promise<ReceiptData | null> {
  if (!/^[0-9a-f-]{36}$/.test(paymentId)) return null;
  const { data: payment } = await db.from("payments").select("*").eq("id", paymentId).maybeSingle<PaymentRow>();
  if (!payment) return loadCustomReceipt(db, paymentId);
  const { data: due } = await db.from("dues").select("id, contract_id, number, due_date").eq("id", payment.due_id).single<{ id: string; contract_id: string; number: number; due_date: string }>();
  if (!due) return null;
  const [{ data: contract }, { data: dues }, { data: company }] = await Promise.all([
    db
      .from("contracts")
      .select("id, program, client_id, clients(full_name, email), businesses(name)")
      .eq("id", due.contract_id)
      .single<{ id: string; program: string; client_id: string; clients: { full_name: string; email: string | null } | null; businesses: { name: string } | null }>(),
    db.from("dues").select("id, number, amount_paise, due_date, status").eq("contract_id", due.contract_id).returns<DueInput[]>(),
    db.from("business_settings").select("legal_name, address, email, phone, gstin").single<ReceiptData["company"]>(),
  ]);
  if (!contract || !dues) return null;
  const { data: payments } = await db
    .from("payments")
    .select("id, due_id, amount_paise, paid_at, reversed_at, created_at")
    .in("due_id", dues.map((d) => d.id))
    .returns<PaymentInput[]>();
  const total = dues.filter((d) => d.status !== "cancelled").reduce((t, d) => t + Number(d.amount_paise), 0);
  return {
    kind: "contract",
    purpose: null,
    receiptNo: receiptLabel(payment.receipt_number),
    company: company ?? { legal_name: "Grow Spark Consulting", address: null, email: null, phone: null, gstin: null },
    clientName: contract.clients?.full_name ?? "",
    clientId: contract.client_id,
    clientEmail: contract.clients?.email ?? null,
    businessName: contract.businesses?.name ?? "",
    contractRef: contractReference(contract.id),
    contractId: contract.id,
    program: contract.program,
    dueNumber: due.number,
    dueDate: due.due_date,
    amountPaise: Number(payment.amount_paise),
    method: payment.method,
    reference: payment.reference,
    paidAt: payment.paid_at,
    totalPaise: total,
    balancePaise: balanceAfterPayment(dues, payments ?? [], payment.id),
    reversed: payment.reversed_at ? { at: payment.reversed_at, reason: payment.reversal_reason ?? "" } : null,
  };
}

type CustomPaymentRow = {
  id: string;
  client_id: string;
  amount_paise: number;
  reference: string;
  receipt_number: number;
  paid_at: string;
  reversed_at: string | null;
  reversal_reason: string | null;
  custom_payment_links: { purpose: string } | null;
  clients: { full_name: string; email: string | null } | null;
};

async function loadCustomReceipt(db: SupabaseClient, paymentId: string): Promise<ReceiptData | null> {
  const { data: p } = await db
    .from("custom_payments")
    .select("id, client_id, amount_paise, reference, receipt_number, paid_at, reversed_at, reversal_reason, custom_payment_links(purpose), clients(full_name, email)")
    .eq("id", paymentId)
    .maybeSingle<CustomPaymentRow>();
  if (!p) return null;
  const [{ data: company }, { data: business }] = await Promise.all([
    db.from("business_settings").select("legal_name, address, email, phone, gstin").single<ReceiptData["company"]>(),
    db.from("businesses").select("name").eq("client_id", p.client_id).order("created_at").limit(1).maybeSingle<{ name: string }>(),
  ]);
  const amount = Number(p.amount_paise);
  return {
    kind: "custom",
    purpose: p.custom_payment_links?.purpose ?? "Payment",
    receiptNo: receiptLabel(p.receipt_number),
    company: company ?? { legal_name: "Grow Spark Consulting", address: null, email: null, phone: null, gstin: null },
    clientName: p.clients?.full_name ?? "",
    clientId: p.client_id,
    clientEmail: p.clients?.email ?? null,
    businessName: business?.name ?? "",
    contractRef: "",
    contractId: "",
    program: "",
    dueNumber: 0,
    dueDate: "",
    amountPaise: amount,
    method: "razorpay",
    reference: p.reference,
    paidAt: p.paid_at,
    totalPaise: amount,
    balancePaise: 0,
    reversed: p.reversed_at ? { at: p.reversed_at, reason: p.reversal_reason ?? "" } : null,
  };
}

const INK = rgb(0.11, 0.1, 0.09);
const MUTED = rgb(0.45, 0.43, 0.41);
const LINE = rgb(0.85, 0.84, 0.82);
const BRAND = rgb(0.075, 0.416, 0.263);

export async function renderReceiptPdf(r: ReceiptData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Receipt ${r.receiptNo}`);
  doc.setProducer("Grow Spark client portal");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595.28, 841.89]);
  const M = 56;
  const W = 595.28 - 2 * M;
  let y = 841.89 - M;

  const text = (t: string, x: number, size: number, font = regular, color = INK) => page.drawText(pdfSafe(t), { x, y, size, font, color });
  const right = (t: string, size: number, font = regular, color = INK, inset = 0) => {
    const s = pdfSafe(t);
    page.drawText(s, { x: M + W - inset - font.widthOfTextAtSize(s, size), y, size, font, color });
  };
  const rule = () => {
    page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness: 0.6, color: LINE });
  };

  if (r.reversed) {
    page.drawRectangle({ x: 0, y: 841.89 - 26, width: 595.28, height: 26, color: rgb(0.99, 0.91, 0.91) });
    page.drawText(pdfSafe(`REVERSED on ${formatDateIST(r.reversed.at)}: ${r.reversed.reason}`).slice(0, 110), {
      x: M,
      y: 841.89 - 17,
      size: 9,
      font: bold,
      color: rgb(0.6, 0.1, 0.1),
    });
    y -= 10;
  }

  text(r.company.legal_name, M, 16, bold, BRAND);
  right("PAYMENT RECEIPT", 12, bold);
  y -= 16;
  for (const line of [r.company.address, [r.company.email, r.company.phone].filter(Boolean).join("  |  "), r.company.gstin ? `GSTIN ${r.company.gstin}` : null]) {
    if (!line) continue;
    text(line, M, 9, regular, MUTED);
    y -= 12;
  }
  y -= 10;
  rule();
  y -= 22;

  const pair = (label: string, value: string, x: number) => {
    page.drawText(pdfSafe(label), { x, y, size: 8, font: bold, color: MUTED });
    page.drawText(pdfSafe(value), { x, y: y - 13, size: 10.5, font: regular, color: INK });
  };
  pair("Receipt number", r.receiptNo, M);
  pair("Date of payment", formatDateIST(r.paidAt), M + W / 2);
  y -= 36;
  pair("Received from", r.clientName, M);
  pair("Business", r.businessName, M + W / 2);
  y -= 36;
  if (r.kind === "custom") {
    pair("For", r.purpose ?? "Payment", M);
  } else {
    pair("Agreement", `${r.program} (${r.contractRef})`, M);
    pair("For", `Due ${r.dueNumber}, due on ${formatDateIST(r.dueDate)}`, M + W / 2);
  }
  y -= 36;
  pair("Payment method", METHOD_LABELS[r.method] ?? r.method, M);
  pair(r.method === "razorpay" ? "Razorpay payment ID" : "UTR / reference", r.reference ?? "-", M + W / 2);
  y -= 44;

  page.drawRectangle({ x: M, y: y - 34, width: W, height: 44, color: rgb(0.93, 0.97, 0.94) });
  y -= 18;
  text("Amount received", M + 14, 11, bold);
  right(formatPaise(r.amountPaise), 15, bold, BRAND, 14);
  y -= 40;

  const row = (label: string, value: string, strong = false) => {
    text(label, M, 10, strong ? bold : regular, strong ? INK : MUTED);
    right(value, 10, strong ? bold : regular);
    y -= 8;
    rule();
    y -= 14;
  };
  if (r.kind === "contract") {
    row("Total fee under this agreement", formatPaise(r.totalPaise));
    row("Paid to date, including this payment", formatPaise(r.totalPaise - r.balancePaise));
    row("Outstanding balance", formatPaise(r.balancePaise), true);
  }

  y -= 16;
  for (const line of [
    "This receipt is generated by the Grow Spark client portal and is valid without a signature.",
    r.method === "razorpay" ? "Paid online through Razorpay." : "Recorded by Grow Spark as a payment received directly.",
  ]) {
    text(line, M, 9, regular, MUTED);
    y -= 13;
  }

  page.drawText(pdfSafe(r.kind === "custom" ? r.receiptNo : `${r.receiptNo}  -  ${r.contractRef}`), { x: M, y: 30, size: 8, font: regular, color: MUTED });
  return doc.save();
}

export function receiptFilename(r: ReceiptData): string {
  return `Grow-Spark-receipt-${r.receiptNo}.pdf`;
}
