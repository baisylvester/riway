"use server";

import { z } from "zod";
import { session, staffAccess } from "@/lib/data";
import { refundMinor } from "@/lib/order-returns";
import { revalidatePath } from "@/lib/revalidation";

type Result = { message: string; ok?: boolean };

export async function recordRefundEvidence(
  _: Result,
  form: FormData,
): Promise<Result> {
  const access = await staffAccess();
  if (!access.allowed || !access.mfa)
    return {
      message: "Market staff access and second-step verification are required.",
    };
  const input = z
    .object({
      refund: z.uuid(),
      disposition: z.enum(["adjusted", "no_change", "final_reconciled"]),
      amount: z
        .string()
        .trim()
        .max(18)
        .transform(refundMinor)
        .pipe(z.number().int().positive()),
      reference: z
        .string()
        .trim()
        .min(5)
        .max(160)
        .regex(/^[^\u0000-\u001f\u007f]*$/),
      confirmed: z.literal("on"),
    })
    .safeParse(Object.fromEntries(form));
  if (!input.success)
    return {
      message: "Enter the verified amount, RIWAY reference and confirmation.",
    };
  const { client } = await session();
  const { data, error } = await client.rpc(
    "record_compensation_refund_evidence",
    {
      p_refund: input.data.refund,
      p_disposition: input.data.disposition,
      p_amount_minor: input.data.amount,
      p_acknowledgement: input.data.reference,
    },
  );
  if (error || data !== true)
    return {
      message:
        error?.code === "40001"
          ? "This evidence was already recorded. Reload to review the existing record."
          : "Evidence could not be recorded. Check the exact amount, RIWAY status and your market role.",
    };
  revalidatePath("/admin/compensation");
  revalidatePath("/admin/compensation/refunds");
  return { ok: true, message: "Verified RIWAY refund evidence recorded." };
}
