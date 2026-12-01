"use server";

import { z } from "zod";
import {
  billingInputSchema,
  billingPdfLimit,
  billingWithdrawalSchema,
} from "@/lib/billing-documents";
import { staffAccess, session } from "@/lib/data";
import { revalidatePath } from "@/lib/revalidation";

type Result = { message: string; ok?: boolean };
function billingProblem(code?: string) {
  if (code === "42501")
    return "Market billing access and second-step verification are required.";
  if (code === "23505")
    return "A document with this number or purpose is already recorded. Check the current documents before retrying.";
  if (code === "BIL01")
    return "Check the original sale document and prior credit notes. Their tax and net amounts limit what can be credited.";
  if (code === "BIL02")
    return "The invoice or receipt tax must match the test tax amount frozen at checkout.";
  if (code === "22023")
    return "Check the document date, payment mode, amounts and selected original payment or refund.";
  return "The update could not be confirmed. Reload and check the current documents before retrying.";
}
function refresh(order: string) {
  revalidatePath("/admin/billing");
  revalidatePath("/admin/orders");
  revalidatePath(`/account/orders/${order}`);
}

export async function recordBillingDocument(
  _: Result,
  form: FormData,
): Promise<Result> {
  const { user, allowed, mfa } = await staffAccess();
  if (!user || !allowed || !mfa) return { message: billingProblem("42501") };
  const fields = billingInputSchema.safeParse(Object.fromEntries(form));
  if (!fields.success)
    return {
      message:
        "Enter the approved document details, exact amounts and confirmation.",
    };
  const file = form.get("pdf");
  if (!(file instanceof File) || file.size < 15 || file.size > billingPdfLimit)
    return { message: "Choose a PDF up to 512 KiB." };
  const bytes = Buffer.from(await file.arrayBuffer());
  if (
    bytes.subarray(0, 5).toString("latin1") !== "%PDF-" ||
    !bytes.subarray(-1024).includes("%%EOF")
  )
    return {
      message: "This file does not have the PDF header and end marker.",
    };

  const value = fields.data;
  const { client } = await session();
  const { data, error } = await client.rpc("record_order_billing_document", {
    p_order: value.order,
    p_kind: value.kind,
    p_refund: value.refund ?? null,
    p_original: value.original ?? null,
    p_issuer: value.issuer,
    p_number: value.number,
    p_issued_on: value.issuedOn,
    p_total: value.total,
    p_tax: value.tax,
    p_live: value.mode === "live",
    p_approval: value.approval,
    p_pdf: bytes.toString("base64"),
  });
  if (error || !z.uuid().safeParse(data).success)
    return { message: billingProblem(error?.code) };
  refresh(value.order);
  return {
    ok: true,
    message: "The approved document is available in the customer’s order.",
  };
}

export async function withdrawBillingDocument(
  _: Result,
  form: FormData,
): Promise<Result> {
  const { user, allowed, mfa } = await staffAccess();
  if (!user || !allowed || !mfa) return { message: billingProblem("42501") };
  const fields = billingWithdrawalSchema.safeParse(Object.fromEntries(form));
  if (!fields.success)
    return { message: "Enter the withdrawal approval reference and confirm." };
  const value = fields.data;
  const { client } = await session();
  const { data, error } = await client.rpc("withdraw_order_billing_document", {
    p_id: value.id,
    p_reference: value.reference,
  });
  if (error || data !== true) return { message: billingProblem(error?.code) };
  refresh(value.order);
  return {
    ok: true,
    message:
      "Customer access to this document and any attached credit notes was withdrawn.",
  };
}
