"use server";

import { z } from "zod";
import { session, staffAccess } from "@/lib/data";
import {
  courierIssueNextStep,
  courierIssueStatus,
  staffCourierAccess,
} from "@/lib/courier-test";
import { revalidatePath } from "@/lib/revalidation";
import {
  bookNinjaVanTestShipment,
  operateNinjaVanTestShipment,
} from "@/services/ninjavan-test";

type Result = { message: string; ok?: boolean };

export async function reviewCourierTestIssue(
  _: Result,
  form: FormData,
): Promise<Result> {
  const access = await staffAccess();
  if (!access.allowed || !access.mfa)
    return { message: "Staff verification required." };
  const input = z
    .object({
      order: z.uuid(),
      status: courierIssueStatus,
      occurredAt: z.iso.datetime({ offset: true }),
      nextStep: courierIssueNextStep,
    })
    .safeParse(Object.fromEntries(form));
  if (!input.success) return { message: "Choose a follow-up for this update." };

  const { order, status, occurredAt, nextStep } = input.data;
  const { client } = await session();
  const result = await client.rpc("review_courier_test_issue", {
    p_order: order,
    p_status: status,
    p_occurred_at: occurredAt,
    p_next_step: nextStep,
  });
  if (result.error)
    return { message: "The carrier review could not be saved." };
  if (result.data !== true)
    return {
      message:
        "This carrier update has changed or already been reviewed. Reload the order.",
    };
  revalidatePath("/admin/orders");
  return { ok: true, message: "Carrier issue review saved." };
}

export async function reconcileCourierTestShipment(
  _: Result,
  form: FormData,
): Promise<Result> {
  const access = await staffAccess();
  if (!access.allowed || !access.mfa)
    return { message: "Staff verification required." };
  const input = z
    .object({
      order: z.uuid(),
      step: z.enum(["shipped", "delivered"]),
      seenAt: z.iso.datetime({ offset: true }),
      confirmed: z.literal("on"),
    })
    .safeParse(Object.fromEntries(form));
  if (!input.success)
    return {
      message:
        "Review the verified carrier event and confirm the test order update.",
    };
  const { order, step, seenAt } = input.data;
  const { client } = await session();
  const result = await client.rpc("apply_test_carrier_reconciliation", {
    p_order: order,
    p_step: step,
    p_seen_at: seenAt,
  });
  if (result.error || result.data !== true)
    return {
      message:
        "The test order or carrier state changed. Refresh the order and review the latest event.",
    };
  revalidatePath("/admin/orders");
  revalidatePath(`/account/orders/${order}`);
  return {
    ok: true,
    message: "Verified sandbox milestone recorded on the order.",
  };
}

export async function manageCourierTestShipment(
  _: Result,
  form: FormData,
): Promise<Result> {
  const v = z
    .object({
      order: z.uuid(),
      operation: z.enum(["book", "waybill", "cancel"]),
    })
    .safeParse(Object.fromEntries(form));
  if (!v.success || form.get("confirmed") !== "on")
    return { message: "Confirm the sandbox courier action." };
  const { allowed, mfa } = await staffAccess();
  if (!allowed || !mfa) return { message: "Staff verification required." };
  const { order, operation } = v.data;
  const { client } = await session();
  const eligible = await client.rpc("staff_courier_test_access", {
    p_order: order,
  });
  const access = staffCourierAccess.safeParse(eligible.data);
  if (eligible.error || !access.success)
    return { message: "Order is outside your courier access." };
  const { market, actor, canBook } = access.data;
  let state;
  try {
    if (operation === "book") {
      const kg = z.coerce.number().min(0.05).max(30).safeParse(form.get("kg"));
      if (!kg.success || !canBook)
        return {
          message:
            "Choose an eligible test delivery and enter its parcel weight.",
        };
      state = await bookNinjaVanTestShipment(order, actor, market, kg.data);
    } else {
      state = await operateNinjaVanTestShipment(order, market, operation);
    }
  } catch {
    revalidatePath("/admin/orders");
    return {
      message:
        "Courier operation could not be verified. Review the existing test shipment and its signed status before retrying.",
    };
  }
  revalidatePath("/admin/orders");
  revalidatePath(`/account/orders/${order}`);
  if (state === "waiting")
    return {
      message: "The existing shipment needs a verified courier update.",
    };
  if (state === "accepted")
    return {
      ok: true,
      message:
        "Ninja Van accepted the sandbox shipment. Awaiting its signed status.",
    };
  if (state === "submitted")
    return {
      ok: true,
      message: "Sandbox cancellation submitted. Awaiting its signed status.",
    };
  return { ok: true, message: "Sandbox waybill saved." };
}
