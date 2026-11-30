import { z } from "zod";

const version = z
  .string()
  .trim()
  .min(3)
  .max(120)
  .regex(/^[^\u0000-\u001f\u007f]*$/);
const currency = z.enum(["PHP", "SGD", "MYR"]);
const money = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const testMandatePolicyForm = z.object({
  rule: z.uuid(),
  cap: z
    .string()
    .trim()
    .max(18)
    .regex(/^\d+(\.\d{1,2})?$/),
  version,
  terms: z.string().trim().min(20).max(8000),
  reference: z.string().trim().min(5).max(160),
  confirmed: z.literal("on"),
});

export const staffTestMandatePolicies = z
  .object({
    id: z.uuid(),
    ruleId: z.uuid(),
    version,
    currency,
    maxMinor: money,
    approvalReference: z.string(),
    checkoutTermsCurrent: z.boolean(),
  })
  .array();

export const myTestMandateSchema = z.object({
  scheduleId: z.uuid(),
  policy: z
    .object({
      id: z.uuid(),
      version,
      terms: z.string(),
      currency,
      maxMinor: money,
    })
    .nullable(),
  mandate: z
    .object({
      id: z.uuid(),
      state: z.enum([
        "pending",
        "authorized",
        "revoked",
        "expired",
        "rejected",
      ]),
      policyId: z.uuid(),
      authorizedAt: z.iso.datetime({ offset: true }).nullable(),
      usable: z.boolean(),
      blockReason: z
        .enum([
          "review_required",
          "provider_declined",
          "provider_review",
          "payment_disabled",
        ])
        .nullable(),
    })
    .nullable(),
});

export const beginTestMandateForm = z.object({
  id: z.uuid(),
  revision: z.coerce.number().int().positive(),
  policy: z.uuid(),
  version,
  consent: z.literal("on"),
});

export const stripeTestCustomer = z.string().regex(/^cus_[A-Za-z0-9]{6,100}$/);
export const stripeTestSetupSession = z
  .string()
  .regex(/^cs_test_[A-Za-z0-9]{6,180}$/);
export const stripeSetupIntent = z.string().regex(/^seti_[A-Za-z0-9]{6,100}$/);
export const stripeSavedMethod = z.string().regex(/^pm_[A-Za-z0-9]{6,100}$/);
