"use server";
import { z } from "zod";
import { revalidatePath } from "@/lib/revalidation";
import { session, staffAccess } from "@/lib/data";
import { refundMinor } from "@/lib/order-returns";
import {
  testTicketPayment,
  testTicketRefund,
  testTicketSession,
} from "@/lib/test-event-tickets";
import {
  reconcileStripeTestEventCheckout,
  reconcileStripeTestEventRefund,
  stripeTestEventTicketCheckoutEnabled,
} from "@/services/stripe-test-event-tickets";
type Result = { message: string; ok?: boolean };
export async function saveEventAdmission(
  _: Result,
  f: FormData,
): Promise<Result> {
  const a = await staffAccess();
  if (!a.allowed || !a.mfa) return { message: "Staff verification required." };
  const v = z
    .object({
      id: z.uuid(),
      capacity: z.number().int().min(1).max(100000),
      revision: z.number().int().nonnegative(),
      reference: z.string().trim().min(3).max(120),
    })
    .safeParse({
      id: f.get("id"),
      capacity: Number(f.get("capacity")),
      revision: Number(f.get("revision")),
      reference: f.get("reference"),
    });
  if (!v.success)
    return {
      message: "Check event, capacity, revision and approval reference.",
    };
  const { client } = await session();
  const { error } = await client.rpc("save_event_admission", {
    p_event: v.data.id,
    p_capacity: v.data.capacity,
    p_revision: v.data.revision,
    p_reference: v.data.reference,
  });
  if (error)
    return {
      message:
        error.code === "40001"
          ? "Rules changed. Reload."
          : "Could not approve capacity. Check your market/compliance role and current attendance.",
    };
  revalidatePath("/admin/events");
  return { ok: true, message: "Capacity approved." };
}
export async function changeEventAttendance(
  _: Result,
  f: FormData,
): Promise<Result> {
  const { client, user } = await session();
  if (!user) return { message: "Sign in required." };
  const v = z
    .object({ id: z.uuid(), revision: z.number().int().nonnegative() })
    .safeParse({ id: f.get("id"), revision: Number(f.get("revision")) });
  if (!v.success || f.get("confirmed") !== "on")
    return { message: "Confirm the registration change." };
  const checkIn = f.get("checkIn") === "on";
  if (checkIn) {
    const a = await staffAccess();
    if (!a.allowed || !a.mfa)
      return { message: "Staff verification required." };
  }
  const { error } = await client.rpc("change_event_attendance", {
    p_id: v.data.id,
    p_revision: v.data.revision,
    p_check_in: checkIn,
  });
  if (error)
    return {
      message:
        error.code === "40001"
          ? "Registration changed. Reload."
          : "Change denied. Check ownership, market, registration status and event time.",
    };
  revalidatePath("/admin/events");
  revalidatePath("/events/[slug]", "page");
  return {
    ok: true,
    message: checkIn ? "Attendee checked in." : "Registration cancelled.",
  };
}

export async function approveTestTickets(
  _: Result,
  form: FormData,
): Promise<Result> {
  if (
    !stripeTestEventTicketCheckoutEnabled() &&
    process.env.RIWAY_MANUAL_SANDBOX !== "1"
  )
    return { message: "Sandbox ticket approval is disabled." };
  const v = z
    .object({
      id: z.uuid(),
      amount: z.string(),
      terms: z.string().trim().min(20).max(4000),
      reference: z.string().trim().min(5).max(120),
    })
    .safeParse(Object.fromEntries(form));
  const amount = v.success ? refundMinor(v.data.amount) : null;
  if (
    !v.success ||
    !amount ||
    amount > 9999999 ||
    form.get("approved") !== "on"
  )
    return { message: "Enter the approved ticket price, terms and reference." };
  const access = await staffAccess();
  if (!access.allowed || !access.mfa)
    return { message: "Staff verification required." };
  const { client } = await session();
  const { error } = await client.rpc("approve_test_event_tickets", {
    p_event: v.data.id,
    p_amount: amount,
    p_terms: v.data.terms,
    p_reference: v.data.reference,
  });
  if (error)
    return {
      message:
        "Ticket approval requires a market event with approved capacity and no prior registrations.",
    };
  revalidatePath("/admin/events");
  revalidatePath("/events/[slug]", "page");
  return { message: "Sandbox ticket sales approved.", ok: true };
}

export async function closeTestTickets(
  _: Result,
  form: FormData,
): Promise<Result> {
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success || form.get("confirmed") !== "on")
    return { message: "Confirm closure of ticket sales." };
  const access = await staffAccess();
  if (!access.allowed || !access.mfa)
    return { message: "Staff verification required." };
  const { client } = await session();
  const { error } = await client.rpc("close_test_event_tickets", {
    p_event: id.data,
  });
  if (error)
    return { message: "Could not close ticket sales for this market." };
  revalidatePath("/admin/events");
  revalidatePath("/events/[slug]", "page");
  return { message: "New ticket sales closed.", ok: true };
}

export async function reconcileTestTicket(
  _: Result,
  form: FormData,
): Promise<Result> {
  const v = z
    .object({
      ticket: z.uuid(),
      type: z.enum(["checkout", "refund"]),
      reference: z.string().trim(),
    })
    .safeParse(Object.fromEntries(form));
  if (!v.success || form.get("verified") !== "on")
    return { message: "Enter the verified Stripe test reference." };
  const access = await staffAccess();
  if (!access.allowed || !access.mfa)
    return { message: "Staff verification required." };
  const refund = v.data.type === "refund";
  const { client } = await session();
  const allowed = await client.rpc("test_event_reconciliation_access", {
    p_ticket: v.data.ticket,
    p_finance: refund,
  });
  const facts = z
    .object({ actor: z.uuid(), paymentId: testTicketPayment.nullable() })
    .safeParse(allowed.data);
  if (allowed.error || !facts.success)
    return { message: "Ticket reconciliation is outside your staff access." };
  try {
    if (refund) {
      if (!facts.data.paymentId)
        return { message: "Verify the original test payment first." };
      await reconcileStripeTestEventRefund({
        ticket: v.data.ticket,
        refund: testTicketRefund.parse(v.data.reference),
        expectedPayment: facts.data.paymentId,
        actor: facts.data.actor,
      });
    } else {
      await reconcileStripeTestEventCheckout(
        testTicketSession.parse(v.data.reference),
        undefined,
        v.data.ticket,
      );
    }
  } catch {
    return {
      message:
        "Stripe test facts did not confirm this Checkout or full refund.",
    };
  }
  revalidatePath("/admin/events");
  revalidatePath("/events/[slug]", "page");
  return { message: "Verified test ticket status updated.", ok: true };
}
