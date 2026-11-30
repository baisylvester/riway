import "server-only";

import type Stripe from "stripe";
import { z } from "zod";
import type { Market } from "@/lib/domain";
import { stripeConfiguration } from "@/lib/stripe-config";
import {
  testTicketCurrency,
  testTicketPayment,
  testTicketRefund,
  testTicketSession,
  testTicketStatus,
} from "@/lib/test-event-tickets";
import { checkedCheckoutUrl, paymentClients } from "./stripe-payments";

const ticketMarker = "riway_test_event_ticket";
const ticketAttempt = z.object({
  id: z.uuid(),
  amountMinor: z.number().int().positive(),
  currency: testTicketCurrency,
  label: z.string().min(1).max(120),
  origin: z.url(),
  path: z.string().regex(/^\/events\/[a-z0-9-]+$/),
  status: testTicketStatus,
  sessionId: testTicketSession.nullable(),
  expiresAt: z.number().int().positive(),
});
type Clients = ReturnType<typeof paymentClients>;

export function stripeTestEventTicketCheckoutEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  if (env.EVENT_TICKETS_STRIPE_TEST_ENABLED !== "true") return false;
  try {
    const config = stripeConfiguration(env);
    return config.mode === "test" && config.checkoutAllowed;
  } catch {
    return false;
  }
}

export function isStripeTestEventTicket(session: Stripe.Checkout.Session) {
  return !!session.metadata?.[ticketMarker];
}

function checkTestMode(clients: Clients) {
  if (clients.config.livemode)
    throw Error("Ticket integration requires Stripe test mode.");
}

function providerId(value: string | { id: string } | null) {
  return typeof value === "string" ? value : (value?.id ?? null);
}

async function applySession(
  session: Stripe.Checkout.Session,
  clients: Clients,
  expected?: string,
) {
  const ticket = z.uuid().parse(session.metadata?.[ticketMarker]);
  const id = testTicketSession.parse(session.id);
  if (
    session.livemode ||
    session.mode !== "payment" ||
    session.client_reference_id !== ticket ||
    (expected && expected !== ticket)
  )
    throw Error("Ticket Checkout reference mismatch.");
  const status =
    session.status === "complete" && session.payment_status === "paid"
      ? "paid"
      : session.status === "expired"
        ? "expired"
        : "pending";
  const result = await clients.database.rpc("apply_test_event_checkout", {
    p_ticket: ticket,
    p_session: id,
    p_status: status,
    p_payment:
      status === "paid"
        ? testTicketPayment.parse(providerId(session.payment_intent))
        : null,
    p_amount: z.number().int().positive().parse(session.amount_total),
    p_currency: testTicketCurrency.parse(session.currency?.toUpperCase()),
  });
  if (result.error) throw Error("Ticket Checkout could not be reconciled.");
  return testTicketStatus.parse(result.data);
}

export async function reconcileStripeTestEventCheckout(
  sessionId: string,
  clients = paymentClients(),
  expected?: string,
) {
  checkTestMode(clients);
  return applySession(
    await clients.stripe.checkout.sessions.retrieve(
      testTicketSession.parse(sessionId),
    ),
    clients,
    expected,
  );
}

export async function startStripeTestEventCheckout(
  input: { event: string; user: string; market: Market; amountMinor: number },
  clients = paymentClients(),
) {
  checkTestMode(clients);
  if (!clients.config.checkoutAllowed)
    throw Error("Test ticket Checkout is closed.");
  const prepared = await clients.database.rpc("prepare_test_event_ticket", {
    p_event: input.event,
    p_user: input.user,
    p_market: input.market,
    p_origin: clients.config.site,
    p_amount: input.amountMinor,
  });
  if (prepared.error) {
    if (prepared.error.code === "23514") return { state: "full" } as const;
    if (prepared.error.code === "22023") return { state: "closed" } as const;
    throw Error("Ticket reservation is unavailable.");
  }
  const attempt = ticketAttempt.parse(prepared.data);
  if (attempt.origin !== clients.config.site)
    throw Error("Ticket origin has changed.");
  if (attempt.status === "paid") return { state: "paid" } as const;

  // Never recreate a new provider session after an uncertain request. Once the
  // provider's minimum expiry window passes, staff can reconcile its exact ID.
  if (!attempt.sessionId) {
    const dispatch = await clients.database.rpc(
      "dispatch_test_event_checkout",
      { p_ticket: attempt.id },
    );
    if (dispatch.error) throw Error("Ticket dispatch could not be recorded.");
    if (dispatch.data !== true) return { state: "pending" } as const;
  }
  const metadata = { [ticketMarker]: attempt.id };
  const session = attempt.sessionId
    ? await clients.stripe.checkout.sessions.retrieve(attempt.sessionId)
    : await clients.stripe.checkout.sessions.create(
        {
          mode: "payment",
          allowed_payment_method_types: ["card"],
          payment_method_options: {
            card: { request_three_d_secure: "automatic" },
          },
          automatic_tax: { enabled: false },
          adaptive_pricing: { enabled: false },
          client_reference_id: attempt.id,
          metadata,
          payment_intent_data: { metadata },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: attempt.currency.toLowerCase(),
                unit_amount: attempt.amountMinor,
                product_data: { name: attempt.label },
              },
            },
          ],
          expires_at: attempt.expiresAt,
          success_url: `${attempt.origin}${attempt.path}?ticket=returned`,
          cancel_url: `${attempt.origin}${attempt.path}?ticket=cancelled`,
        },
        { idempotencyKey: `riway-test-event-${attempt.id}` },
      );
  const state = await applySession(session, clients, attempt.id);
  if (state === "pending" && session.status === "open")
    return { state: "redirect", url: checkedCheckoutUrl(session.url) } as const;
  return { state } as const;
}

export async function reconcileStripeTestEventRefund(
  input: {
    ticket: string;
    refund: string;
    expectedPayment: string;
    actor: string;
  },
  clients = paymentClients(),
) {
  checkTestMode(clients);
  const refund = await clients.stripe.refunds.retrieve(
    testTicketRefund.parse(input.refund),
  );
  const payment = testTicketPayment.parse(providerId(refund.payment_intent));
  if (
    refund.id !== input.refund ||
    refund.status !== "succeeded" ||
    payment !== input.expectedPayment
  )
    throw Error("Ticket refund is pending or does not match.");
  const intent = await clients.stripe.paymentIntents.retrieve(payment);
  if (
    intent.livemode ||
    intent.id !== payment ||
    intent.metadata?.[ticketMarker] !== input.ticket
  )
    throw Error("Refund does not belong to the test ticket.");
  const result = await clients.database.rpc("apply_test_event_refund", {
    p_ticket: input.ticket,
    p_refund: refund.id,
    p_payment: payment,
    p_amount: refund.amount,
    p_currency: testTicketCurrency.parse(refund.currency.toUpperCase()),
    p_actor: input.actor,
  });
  if (result.error) throw Error("Ticket refund could not be reconciled.");
}

export async function checkPendingStripeTestEventTickets(clients: Clients) {
  if (clients.config.livemode) return null;
  const batch = await clients.database.rpc("claim_test_event_checkout_checks", {
    p_limit: 10,
  });
  if (batch.error?.code === "PGRST202") return null;
  if (batch.error) throw Error("Ticket reconciliation queue unavailable.");
  const entries = z
    .array(z.object({ id: z.uuid(), sessionId: testTicketSession }))
    .max(10)
    .parse(batch.data);
  if (!entries.length) return null;
  let checked = 0,
    failed = 0;
  for (const entry of entries) {
    try {
      await reconcileStripeTestEventCheckout(
        entry.sessionId,
        clients,
        entry.id,
      );
      checked++;
    } catch {
      failed++;
    }
  }
  return { checked, failed };
}
