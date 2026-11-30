import { z } from "zod";
import { marketSchema } from "./domain";

export const workerLabels = {
  payments: "Payment reconciliation",
  refunds: "Refund reconciliation",
  email: "Notifications",
  compensation: "RIWAY volume sync",
} as const;
export const workerKeySchema = z.enum([
  "payments",
  "refunds",
  "email",
  "compensation",
]);

export const queueLabels = {
  stripe_test: "Stripe · test",
  stripe_live: "Stripe · live",
  xendit_test: "Xendit · test",
  xendit_live: "Xendit · live",
  refunds_test: "Refunds · test",
  refunds_live: "Refunds · live",
  market_email: "Market-tagged email",
  compensation: "RIWAY compensation",
} as const;

const timestamp = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();
export const workerAlertSchema = z.object({
  worker: workerKeySchema,
  threshold: z.number().int().min(2).max(60),
  approvalReference: z.string(),
  incidentOpenedAt: timestamp.nullable(),
});
export const integrationHealthSchema = z.object({
  market: marketSchema,
  checkedAt: timestamp,
  workers: z
    .object({
      key: workerKeySchema,
      outcome: z.enum(["succeeded", "failed", "disabled"]),
      lastScheduledAt: timestamp,
      lastSuccessAt: timestamp.nullable(),
    })
    .array()
    .max(4),
  queues: z
    .object({
      key: z.enum(
        Object.keys(queueLabels) as [
          keyof typeof queueLabels,
          ...(keyof typeof queueLabels)[],
        ],
      ),
      waiting: count,
      due: count,
      review: count,
      recentFailures: count,
      oldestDueAt: timestamp.nullable(),
    })
    .array()
    .length(8),
});

type WorkerObservation = z.infer<
  typeof integrationHealthSchema
>["workers"][number];

export function workerStatus(
  worker: WorkerObservation | undefined,
  checkedAt: string,
  staleMinutes: number,
) {
  if (!worker) return "No observation";
  if (
    Date.parse(checkedAt) - Date.parse(worker.lastScheduledAt) >
    staleMinutes * 60000
  )
    return "Late";
  switch (worker.outcome) {
    case "disabled":
      return "Disabled";
    case "failed":
      return "Failed";
    case "succeeded":
      return "Succeeded";
  }
}
