import { z } from "zod";
import { marketSchema } from "./domain";

export const courierTracking = z
  .string()
  .min(9)
  .max(80)
  .regex(/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/);
export const courierStatus = z.enum([
  "ready",
  "in_transit",
  "out_for_delivery",
  "delivery_exception",
  "returning",
  "returned",
  "cancelled",
  "delivered",
]);

export const staffCourierAccess = z.object({
  actor: z.uuid(),
  market: marketSchema,
  canBook: z.boolean(),
});
export const courierTrackingView = z.object({
  reconciliation: z
    .object({
      step: z.enum(["shipped", "delivered"]),
      seenAt: z.iso.datetime({ offset: true }),
    })
    .nullable()
    .optional(),
  exists: z.boolean(),
  canBook: z.boolean(),
  trackingId: courierTracking.nullable(),
  status: courierStatus.nullable(),
  waybillAvailable: z.boolean(),
  waybillRequested: z.boolean(),
  cancellationRequested: z.boolean(),
  events: z
    .array(
      z.object({
        status: courierStatus,
        occurredAt: z.iso.datetime({ offset: true }),
      }),
    )
    .max(20),
});
export type CourierTrackingView = z.infer<typeof courierTrackingView>;
