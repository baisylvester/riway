import { z } from "zod";
import { marketSchema } from "./domain";

export const memberIdentifier = z
  .string()
  .trim()
  .min(2)
  .max(128)
  .regex(/^[^\u0000-\u001f\u007f]+$/);
export const riwayEvidenceReference = z
  .string()
  .trim()
  .min(5)
  .max(200)
  .regex(/^[^\u0000-\u001f\u007f]+$/);
export const verificationCode = z
  .string()
  .trim()
  .regex(/^[a-f0-9]{32}$/);
export const volumeExternalReference = z
  .string()
  .regex(/^riway-web:order:[0-9a-f-]{36}:(paid|reversed)$/);
export const volumeCurrency = z.enum(["PHP", "SGD", "MYR"]);

const claim = z.object({
  id: z.uuid(),
  market: marketSchema,
  memberId: memberIdentifier,
  validUntil: z.iso.datetime({ offset: true }),
});
export const myRiwayClaim = z.object({
  available: z.boolean(),
  claim: claim
    .extend({
      status: z.enum(["pending", "verified", "withdrawn", "expired"]),
      challenge: verificationCode.nullable(),
      verifiedSponsorId: z.string().nullable(),
      reviewedAt: z.iso.datetime({ offset: true }).nullable(),
    })
    .nullable(),
});
export const staffRiwayClaims = claim
  .extend({ createdAt: z.iso.datetime({ offset: true }) })
  .array()
  .max(25);
export const riwayVolumeTarget = z.object({
  id: z.uuid(),
  orderId: z.uuid(),
  market: marketSchema,
  eventType: z.enum(["order_paid", "order_reversed"]),
  status: z.enum(["pending", "processing", "failed", "acknowledged"]),
  attempts: z.number().int().nonnegative(),
  externalReference: volumeExternalReference,
  amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: volumeCurrency,
});
