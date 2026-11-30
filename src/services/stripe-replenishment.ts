import "server-only";
import Stripe from "stripe";
import { z } from "zod";
import { stripeConfiguration } from "@/lib/stripe-config";
import { checkedCheckoutUrl, paymentClients } from "./stripe-payments";
import {
  stripeSavedMethod,
  stripeSetupIntent,
  stripeTestCustomer,
  stripeTestSetupSession,
} from "@/lib/replenishment-mandates";

const marker = "riway_replenishment_test_mandate";
const configurationId = z.string().regex(/^pmc_[A-Za-z0-9]{6,100}$/);
const setupRequest = z.object({
  id: z.uuid(),
  currency: z.enum(["php", "sgd", "myr"]),
  customer: stripeTestCustomer.nullable(),
  session: stripeTestSetupSession.nullable(),
  expiresAt: z.number().int(),
});

export function stripeTestMandateConfiguration(
  env: Record<string, string | undefined> = process.env,
) {
  if (env.REPLENISHMENT_STRIPE_TEST_ENABLED !== "true") return null;
  const methodConfiguration = configurationId.safeParse(
    env.REPLENISHMENT_STRIPE_TEST_METHOD_CONFIGURATION,
  );
  if (!methodConfiguration.success) return null;
  try {
    const config = stripeConfiguration(env);
    return config.mode === "test" && config.checkoutAllowed
      ? methodConfiguration.data
      : null;
  } catch {
    return null;
  }
}

type Clients = ReturnType<typeof paymentClients>;
type ExpandableId = string | { id: string } | null | undefined;
function id(value: ExpandableId) {
  return typeof value === "string" ? value : value?.id;
}

function assertSetupSession(s: Stripe.Checkout.Session, mandate: string) {
  if (
    s.mode !== "setup" ||
    s.livemode ||
    s.client_reference_id !== mandate ||
    s.metadata?.[marker] !== mandate ||
    !stripeTestSetupSession.safeParse(s.id).success
  )
    throw new Error("Stripe sandbox setup session does not match consent.");
}

export function isTestReplenishmentSetup(
  session: Pick<Stripe.Checkout.Session, "mode" | "metadata">,
) {
  return session.mode === "setup" && !!session.metadata?.[marker];
}

export async function openStripeTestMandate(
  mandate: string,
  methodConfiguration: string,
  clients = paymentClients(),
) {
  const { stripe, database, config } = clients;
  if (
    config.livemode ||
    !config.checkoutAllowed ||
    !configurationId.safeParse(methodConfiguration).success
  )
    throw new Error("Stripe test setup is unavailable.");
  const record = await database.rpc("test_replenishment_setup", {
    p_id: mandate,
  });
  const parsed = setupRequest.safeParse(record.data);
  if (record.error || !parsed.success || parsed.data.id !== mandate)
    throw new Error("Sandbox consent could not be loaded.");
  const attempt = parsed.data;
  const rpcBind = (customer: string, session: string | null) =>
    database.rpc("bind_test_replenishment_setup", {
      p_id: mandate,
      p_customer: customer,
      p_session: session,
    });
  let customer = attempt.customer;
  const metadata = { [marker]: mandate };
  if (!customer) {
    const created = await stripe.customers.create(
      { metadata },
      { idempotencyKey: `riway-test-mandate-customer-${mandate}` },
    );
    if (created.livemode || created.metadata[marker] !== mandate)
      throw new Error(
        "Stripe customer is outside the verified sandbox consent.",
      );
    customer = stripeTestCustomer.parse(created.id);
    const bound = await rpcBind(customer, null);
    if (bound.error || bound.data !== true)
      throw new Error("Sandbox customer could not be bound.");
  }
  const returnUrl = `${config.site}/account/replenishment`;
  const hosted = attempt.session
    ? await stripe.checkout.sessions.retrieve(attempt.session)
    : await stripe.checkout.sessions.create(
        {
          mode: "setup",
          integration_identifier: "riway_replenishment_vqkxmgpl",
          currency: attempt.currency,
          customer,
          client_reference_id: mandate,
          metadata,
          setup_intent_data: { metadata },
          payment_method_configuration: methodConfiguration,
          expires_at: attempt.expiresAt,
          success_url: `${returnUrl}?testSetup=returned`,
          cancel_url: `${returnUrl}?testSetup=cancelled`,
        },
        { idempotencyKey: `riway-test-mandate-checkout-${mandate}` },
      );
  assertSetupSession(hosted, mandate);
  if (id(hosted.customer) !== customer)
    throw new Error("Stripe setup owner does not match.");
  const bound = await rpcBind(customer, hosted.id);
  if (bound.error || bound.data !== true)
    throw new Error("Stripe setup binding failed.");
  return hosted.status === "complete"
    ? `${returnUrl}?testSetup=returned`
    : checkedCheckoutUrl(hosted.url);
}

export async function reconcileStripeTestMandate(
  sessionId: string,
  clients = paymentClients(),
) {
  const { stripe, database, config } = clients;
  if (config.livemode || !stripeTestSetupSession.safeParse(sessionId).success)
    throw new Error("Invalid verified sandbox setup session.");
  const hosted = await stripe.checkout.sessions.retrieve(sessionId);
  const mandate = z.uuid().parse(hosted.metadata?.[marker]);
  assertSetupSession(hosted, mandate);
  const customer = stripeTestCustomer.parse(id(hosted.customer));
  let outcome: "expired" | "rejected" | "authorized" = "expired";
  let setup: string | null = null;
  let method: string | null = null;
  if (hosted.status === "complete") {
    const intent = await stripe.setupIntents.retrieve(
      stripeSetupIntent.parse(id(hosted.setup_intent)),
      { expand: ["payment_method"] },
    );
    if (
      intent.livemode ||
      intent.metadata?.[marker] !== mandate ||
      id(intent.customer) !== customer
    )
      throw new Error("SetupIntent authorization does not match consent.");
    if (intent.status === "processing") return "pending";
    if (intent.status !== "succeeded" || intent.usage !== "off_session")
      outcome = "rejected";
    else {
      const expanded = intent.payment_method;
      if (!expanded || typeof expanded === "string")
        throw new Error("SetupIntent payment method could not be verified.");
      if (expanded.livemode || id(expanded.customer) !== customer)
        throw new Error(
          "The payment method is not attached to this sandbox customer.",
        );
      if (expanded.type !== "card") outcome = "rejected";
      else {
        outcome = "authorized";
        setup = stripeSetupIntent.parse(intent.id);
        method = stripeSavedMethod.parse(expanded.id);
      }
    }
  } else if (hosted.status !== "expired") return "pending";
  const result = await database.rpc("apply_test_replenishment_setup", {
    p_id: mandate,
    p_live: false,
    p_customer: customer,
    p_session: hosted.id,
    p_outcome: outcome,
    p_intent: setup,
    p_method: method,
  });
  if (result.error)
    throw new Error("Stripe setup reconciliation could not be persisted.");
  return result.data as string;
}

const stripePaymentIntent = z.string().regex(/^pi_[A-Za-z0-9]{6,180}$/);
const claimedCharges = z
  .object({
    attemptId: z.uuid(),
    orderId: z.uuid(),
    lease: z.uuid(),
  })
  .array()
  .max(10);
const dispatchCharge = z.object({
  action: z.enum(["create", "retrieve"]),
  attemptId: z.uuid(),
  orderId: z.uuid(),
  mandateId: z.uuid(),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.enum(["php", "sgd", "myr"]),
  intentId: stripePaymentIntent.nullable(),
  customer: stripeTestCustomer,
  method: stripeSavedMethod,
});
type Dispatch = z.infer<typeof dispatchCharge>;
const chargeMarker = "riway_replenishment_test_attempt";

export function isStripeTestRenewal(
  intent: Pick<Stripe.PaymentIntent, "metadata">,
) {
  return !!intent.metadata?.[chargeMarker];
}

async function persistStripeTestIntent(
  intent: Stripe.PaymentIntent,
  eventId: string,
  clients: Clients,
  expected?: Dispatch,
) {
  const attemptId = z.uuid().parse(intent.metadata[chargeMarker]);
  const orderId = z.uuid().parse(intent.metadata.order_id);
  const mandateId = z.uuid().parse(intent.metadata[marker]);
  const customer = stripeTestCustomer.parse(id(intent.customer));
  const method = id(intent.payment_method);
  if (
    clients.config.livemode ||
    intent.livemode ||
    !stripePaymentIntent.safeParse(intent.id).success ||
    (expected &&
      (attemptId !== expected.attemptId ||
        orderId !== expected.orderId ||
        mandateId !== expected.mandateId ||
        customer !== expected.customer ||
        (method && method !== expected.method) ||
        intent.amount !== expected.amount ||
        intent.currency !== expected.currency))
  ) {
    throw new Error("Stripe sandbox intent does not match the reserved order.");
  }
  const response = await clients.database.rpc(
    "apply_test_replenishment_payment",
    {
      p_attempt: attemptId,
      p_order: orderId,
      p_live: false,
      p_event: eventId,
      p_intent: intent.id,
      p_customer: customer,
      p_method: method ?? null,
      p_amount: intent.amount,
      p_currency: intent.currency,
      p_status: intent.status,
      p_received: intent.amount_received,
    },
  );
  if (response.error || typeof response.data !== "string")
    throw new Error("Stripe sandbox settlement could not be persisted.");
  return response.data;
}

export async function reconcileStripeTestRenewal(
  paymentIntent: string,
  eventId: string,
  clients = paymentClients(),
) {
  if (
    clients.config.livemode ||
    !stripePaymentIntent.safeParse(paymentIntent).success
  )
    throw new Error("Invalid Stripe sandbox payment reference.");
  const intent = await clients.stripe.paymentIntents.retrieve(paymentIntent);
  return persistStripeTestIntent(intent, eventId, clients);
}

async function runStripeTestCharge(dispatch: Dispatch, clients: Clients) {
  const { stripe } = clients;
  let intent: Stripe.PaymentIntent;
  if (dispatch.action === "retrieve") {
    intent = await stripe.paymentIntents.retrieve(
      stripePaymentIntent.parse(dispatch.intentId),
    );
  } else {
    try {
      intent = await stripe.paymentIntents.create(
        {
          amount: dispatch.amount,
          currency: dispatch.currency,
          customer: dispatch.customer,
          payment_method: dispatch.method,
          automatic_payment_methods: {
            enabled: true,
            allow_redirects: "never",
          },
          off_session: true,
          confirm: true,
          metadata: {
            [chargeMarker]: dispatch.attemptId,
            [marker]: dispatch.mandateId,
            order_id: dispatch.orderId,
          },
        },
        { idempotencyKey: `riway-test-renewal-charge-${dispatch.attemptId}` },
      );
    } catch (error) {
      if (
        !(error instanceof Stripe.errors.StripeCardError) ||
        !error.payment_intent
      )
        throw error;
      intent = await stripe.paymentIntents.retrieve(
        stripePaymentIntent.parse(error.payment_intent.id),
      );
    }
  }
  await persistStripeTestIntent(
    intent,
    `test-renewal:${intent.id}:${intent.status}`,
    clients,
    dispatch,
  );
  if (
    [
      "requires_action",
      "requires_payment_method",
      "requires_confirmation",
      "requires_capture",
    ].includes(intent.status)
  ) {
    // First bind the observed intent. If cancel's result is ambiguous, the
    // next worker re-reads this intent before deciding what to do.
    const cancelled = await stripe.paymentIntents.cancel(
      intent.id,
      { cancellation_reason: "abandoned" },
      { idempotencyKey: `riway-test-renewal-cancel-${dispatch.attemptId}` },
    );
    await persistStripeTestIntent(
      cancelled,
      `test-renewal:${cancelled.id}:${cancelled.status}`,
      clients,
      dispatch,
    );
  }
}

export async function runStripeTestReplenishment(
  clients: Clients,
  env: Record<string, string | undefined> = process.env,
) {
  if (
    clients.config.livemode ||
    env.REPLENISHMENT_STRIPE_TEST_ENABLED !== "true"
  )
    return null;
  const enabled =
    env.REPLENISHMENT_STRIPE_TEST_CHARGES === "true" &&
    !!stripeTestMandateConfiguration(env);
  let reserved = 0;
  if (enabled) {
    const prepared = await clients.database.rpc(
      "prepare_test_replenishment_charges",
      {
        p_origin: clients.config.site,
      },
    );
    if (prepared.error || !Number.isInteger(prepared.data))
      throw new Error("Stripe sandbox schedule preparation is unavailable.");
    reserved = prepared.data;
  }
  const result = await clients.database.rpc("claim_test_replenishment_charges");
  if (
    !enabled &&
    result.error &&
    ["42883", "PGRST202"].includes(result.error.code)
  )
    return { reserved, checked: 0, failed: 0 };
  const parsed = claimedCharges.safeParse(result.data);
  if (result.error || !parsed.success)
    throw new Error("Stripe sandbox reconciliation is unavailable.");
  let checked = 0;
  let failed = 0;
  for (const claim of parsed.data) {
    try {
      const authorized = await clients.database.rpc(
        "dispatch_test_replenishment_charge",
        {
          p_attempt: claim.attemptId,
          p_lease: claim.lease,
          p_enabled: enabled,
        },
      );
      if (authorized.error)
        throw new Error("Dispatch authorization is unavailable.");
      if (!authorized.data) continue;
      const dispatch = dispatchCharge.parse(authorized.data);
      if (
        dispatch.attemptId !== claim.attemptId ||
        dispatch.orderId !== claim.orderId ||
        (dispatch.action === "create" && !enabled)
      )
        throw new Error("Dispatch authorization does not match the claim.");
      await runStripeTestCharge(dispatch, clients);
      checked++;
    } catch {
      failed++;
    }
  }
  return { reserved, checked, failed };
}
