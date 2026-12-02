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

export const courierStatusLabels: Record<
  z.infer<typeof courierStatus>,
  string
> = {
  ready: "Ready for pickup",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivery_exception: "Delivery needs attention",
  returning: "Returning to sender",
  returned: "Returned to sender",
  cancelled: "Cancelled by carrier",
  delivered: "Delivered",
};

export const courierIssueStatus = z.enum([
  "delivery_exception",
  "returning",
  "returned",
]);

export const courierIssueNextStep = z.enum([
  "carrier_follow_up",
  "customer_follow_up",
  "return_inspection",
]);

export const courierIssueNextStepLabels: Record<
  z.infer<typeof courierIssueNextStep>,
  string
> = {
  carrier_follow_up: "Follow up with the carrier",
  customer_follow_up: "Contact the customer",
  return_inspection: "Check the returned parcel",
};

const courierIssueEvent = z.object({
  status: courierIssueStatus,
  occurredAt: z.iso.datetime({ offset: true }),
});

export const courierIssueQueue = z
  .array(courierIssueEvent.extend({ orderId: z.uuid(), market: marketSchema }))
  .max(20);

export const staffCourierAccess = z.object({
  actor: z.uuid(),
  market: marketSchema,
  canBook: z.boolean(),
});
export const courierTrackingView = z.object({
  issue: courierIssueEvent
    .extend({
      review: z
        .object({
          nextStep: courierIssueNextStep,
          reviewedAt: z.iso.datetime({ offset: true }),
        })
        .nullable(),
    })
    .nullable()
    .optional(),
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
