import { z } from "zod";
import { marketSchema } from "./domain";
import { refundMinor } from "./order-returns";
import { pageNumber } from "./pagination";

export const billingKinds = {
  receipt: "Receipt",
  invoice: "Invoice",
  credit_note: "Credit note",
} as const;
const kind = z.enum(["receipt", "invoice", "credit_note"]);
const originalKind = z.enum(["receipt", "invoice"]);
const currency = z.enum(["PHP", "SGD", "MYR"]);
const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\u0000-\u001f\u007f]*$/);
const moneyInput = z
  .string()
  .trim()
  .max(18)
  .transform(refundMinor)
  .pipe(z.number().int().nonnegative());
const amount = z.number().int().positive();
export const billingPdfLimit = 512 * 1024;
export const billingPageSize = 25;
export const billingPageIndex = (value: unknown) => pageNumber(value) - 1;

export const billingInputSchema = z
  .object({
    order: z.uuid(),
    kind,
    issuer: text(2, 120),
    number: text(1, 80),
    issuedOn: z.iso.date(),
    total: moneyInput,
    tax: moneyInput,
    refund: z.preprocess(
      (v) => (v === "" ? undefined : v),
      z.uuid().optional(),
    ),
    original: z.preprocess(
      (v) => (v === "" ? undefined : v),
      z.uuid().optional(),
    ),
    mode: z.enum(["test", "live"]),
    approval: text(5, 160),
    confirmed: z.literal("on"),
  })
  .refine(
    (value) =>
      value.total > 0 &&
      value.tax <= value.total &&
      (value.kind === "credit_note"
        ? !!value.refund && !!value.original
        : !value.refund && !value.original),
  );

export const billingWithdrawalSchema = z.object({
  id: z.uuid(),
  order: z.uuid(),
  reference: text(5, 160),
  confirmed: z.literal("on"),
});

export const billingDocumentList = z.object({
  total: z.number().int().nonnegative(),
  page: z.number().int().nonnegative(),
  documents: z
    .object({
      id: z.uuid(),
      kind,
      number: text(1, 80),
      issuer: text(2, 120),
      issuedOn: z.iso.date(),
      currency,
      totalMinor: amount,
      taxMinor: z.number().int().nonnegative(),
      livemode: z.boolean(),
      withdrawn: z.boolean(),
      originalDocumentId: z.uuid().nullable(),
    })
    .array()
    .max(billingPageSize),
});
export type BillingDocumentList = z.infer<typeof billingDocumentList>;

export const staffBillingDocuments = billingDocumentList.extend({
  market: marketSchema,
  currency,
  totalMinor: amount,
  paymentLivemode: z.boolean().nullable(),
  originals: z
    .object({
      id: z.uuid(),
      kind: originalKind,
      number: text(1, 80),
      issuer: text(2, 120),
    })
    .array()
    .max(2),
  refunds: z.object({ id: z.uuid(), amountMinor: amount }).array(),
});
export const billingPdfSchema = z.object({
  id: z.uuid(),
  kind,
  pdf: z
    .string()
    .max(710000)
    .regex(/^[A-Za-z0-9+/=\r\n]+$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
