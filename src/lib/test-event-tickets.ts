import { z } from "zod";

export const testTicketCurrency = z.enum(["PHP", "SGD", "MYR"]);
export const testTicketStatus = z.enum([
  "pending",
  "paid",
  "expired",
  "refunded",
]);
export const testTicketSession = z
  .string()
  .regex(/^cs_test_[A-Za-z0-9_]{6,180}$/);
export const testTicketRefund = z.string().regex(/^re_[A-Za-z0-9_]{6,180}$/);
export const testTicketPayment = z.string().regex(/^pi_[A-Za-z0-9_]{6,180}$/);
export const testTicketView = z.object({
  amountMinor: z.number().int().positive(),
  currency: testTicketCurrency,
  terms: z.string(),
  open: z.boolean(),
  closed: z.boolean(),
  approvalReference: z.string().nullable(),
  total: z.number().int().nonnegative(),
  tickets: z.array(
    z.object({
      id: z.uuid(),
      status: testTicketStatus,
      createdAt: z.iso.datetime({ offset: true }),
      expiresAt: z.iso.datetime({ offset: true }),
      sessionId: testTicketSession.nullable(),
      paymentId: testTicketPayment.nullable(),
      refundId: testTicketRefund.nullable(),
    }),
  ),
});

export type TestTicketView = z.infer<typeof testTicketView>;
