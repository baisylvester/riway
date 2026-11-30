"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { currentMarket, session } from "@/lib/data";
import { revalidatePath } from "@/lib/revalidation";
import {
  startStripeTestEventCheckout,
  stripeTestEventTicketCheckoutEnabled,
} from "@/services/stripe-test-event-tickets";

type Result = { message: string; ok?: boolean };

export async function startTestTicket(
  _: Result,
  form: FormData,
): Promise<Result> {
  if (!stripeTestEventTicketCheckoutEnabled())
    return { message: "Sandbox checkout is unavailable." };
  const input = z
    .object({
      event: z.uuid(),
      amount: z.coerce.number().int().positive().max(9999999),
    })
    .safeParse(Object.fromEntries(form));
  if (!input.success || form.get("accepted") !== "on")
    return { message: "Review and accept the sandbox ticket terms." };
  const { user, contactVerified } = await session();
  if (!user || !contactVerified)
    return { message: "Sign in with a verified email to book." };
  let result: Awaited<ReturnType<typeof startStripeTestEventCheckout>>;
  try {
    result = await startStripeTestEventCheckout({
      event: input.data.event,
      user: user.id,
      market: await currentMarket(),
      amountMinor: input.data.amount,
    });
  } catch {
    revalidatePath("/events/[slug]", "page");
    return {
      message:
        "Checkout could not be confirmed. Review your ticket before trying again.",
    };
  }
  revalidatePath("/events/[slug]", "page");
  if (result.state === "redirect") redirect(result.url);
  if (result.state === "full") return { message: "All seats are reserved." };
  if (result.state === "closed")
    return { message: "Ticket booking has closed." };
  if (result.state === "paid")
    return { message: "Your test ticket is confirmed.", ok: true };
  if (result.state === "expired")
    return {
      message:
        "The test checkout expired. You can reserve again while seats are available.",
    };
  return { message: "Your seat is held while payment is checked." };
}
