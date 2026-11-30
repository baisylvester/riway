import { z } from "zod";
import { marketSchema } from "./domain";

export const compensationRefundLabels = {
  awaiting_original: "Awaiting RIWAY acknowledgement of original volume",
  pending: "Awaiting a verified RIWAY adjustment result",
  adjusted: "RIWAY adjustment recorded",
  no_change: "RIWAY confirmed no adjustment",
  awaiting_reversal: "Included in the original full reversal workflow",
  covered_by_reversal: "Covered by the acknowledged reversal",
  final_review: "Final RIWAY reconciliation required",
  covered_by_final_review: "Included in the final RIWAY reconciliation",
  final_reconciled: "Final RIWAY reconciliation recorded",
} as const;

export const compensationRefundSchema = z.object({
  market: marketSchema,
  page: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  canRecord: z.boolean(),
  refunds: z
    .object({
      id: z.uuid(),
      orderId: z.uuid(),
      amountMinor: z.number().int().positive(),
      cumulativeMinor: z.number().int().positive(),
      currency: z.enum(["PHP", "SGD", "MYR"]),
      livemode: z.boolean(),
      settledAt: z.iso.datetime({ offset: true }),
      status: z.enum(
        Object.keys(compensationRefundLabels) as [
          keyof typeof compensationRefundLabels,
          ...(keyof typeof compensationRefundLabels)[],
        ],
      ),
      acknowledgement: z.string().nullable(),
    })
    .array()
    .max(25),
});
