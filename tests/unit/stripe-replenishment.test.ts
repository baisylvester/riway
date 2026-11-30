import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { stripeConfiguration } from "@/lib/stripe-config";
import type { paymentClients } from "@/services/stripe-payments";
import {
  openStripeTestMandate,
  reconcileStripeTestMandate,
  reconcileStripeTestRenewal,
  runStripeTestReplenishment,
  stripeTestMandateConfiguration,
} from "@/services/stripe-replenishment";

const env = {
  STRIPE_MODE: "test",
  STRIPE_SECRET_KEY: "sk_test_fixture",
  STRIPE_WEBHOOK_SECRET: "whsec_fixture",
  NEXT_PUBLIC_SITE_URL: "https://riway-test.example.invalid",
  NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-only",
  PAYMENT_WORKER_SECRET: "x".repeat(32),
  REPLENISHMENT_STRIPE_TEST_ENABLED: "true",
  REPLENISHMENT_STRIPE_TEST_CHARGES: "true",
  REPLENISHMENT_STRIPE_TEST_METHOD_CONFIGURATION: "pmc_sandboxConfig",
};
const mandate = "86000000-0000-4000-8000-000000000001";
const attempt = "86000000-0000-4000-8000-000000000002";
const order = "86000000-0000-4000-8000-000000000003";
const lease = "86000000-0000-4000-8000-000000000004";
const customer = "cus_fixtureCustomer";
const hosted = "cs_test_fixtureSession";
const setup = "seti_fixtureSetup";
const method = "pm_fixtureMethod";
const intentId = "pi_fixtureIntent";
const consent = { riway_replenishment_test_mandate: mandate };
const canonicalIntent = {
  id: intentId,
  livemode: false,
  amount: 500,
  amount_received: 500,
  currency: "php",
  status: "succeeded",
  customer,
  payment_method: method,
  metadata: {
    ...consent,
    order_id: order,
    riway_replenishment_test_attempt: attempt,
  },
};

function fakeStripe() {
  const session = {
    id: hosted,
    mode: "setup",
    livemode: false,
    client_reference_id: mandate,
    metadata: consent,
    status: "complete",
    customer,
    setup_intent: setup,
    url: "https://checkout.stripe.com/c/pay/fixture",
  };
  const getCheckout = vi.fn(async () => session);
  const openCheckout = vi.fn(async () => ({ ...session, status: "open" }));
  const getSetup = vi.fn(async () => ({
    id: setup,
    livemode: false,
    usage: "off_session",
    metadata: consent,
    status: "succeeded",
    customer,
    payment_method: { id: method, livemode: false, customer, type: "card" },
  }));
  const createIntent = vi.fn(async () => canonicalIntent);
  const retrieveIntent = vi.fn(async () => canonicalIntent);
  const cancelIntent = vi.fn(async () => ({
    ...canonicalIntent,
    status: "canceled",
    amount_received: 0,
  }));
  const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>) => {
    const defaults: Record<string, unknown> = {
      test_replenishment_setup: {
        id: mandate,
        currency: "php",
        customer,
        session: null,
        expiresAt: 1796010000,
      },
      bind_test_replenishment_setup: true,
      apply_test_replenishment_setup: "authorized",
      prepare_test_replenishment_charges: 1,
      claim_test_replenishment_charges: [
        { attemptId: attempt, orderId: order, lease },
      ],
      dispatch_test_replenishment_charge: {
        action: "create",
        attemptId: attempt,
        orderId: order,
        mandateId: mandate,
        amount: 500,
        currency: "php",
        intentId: null,
        customer,
        method,
      },
      apply_test_replenishment_payment: "paid",
    };
    return { data: defaults[name], error: null };
  });
  const clients = {
    config: stripeConfiguration(env),
    database: { rpc },
    stripe: {
      checkout: { sessions: { retrieve: getCheckout, create: openCheckout } },
      setupIntents: { retrieve: getSetup },
      paymentIntents: {
        create: createIntent,
        retrieve: retrieveIntent,
        cancel: cancelIntent,
      },
    },
  } as unknown as ReturnType<typeof paymentClients>;
  return {
    clients,
    rpc,
    openCheckout,
    getSetup,
    createIntent,
    retrieveIntent,
    cancelIntent,
  };
}

describe("Stripe test auto-replenishment", () => {
  it("uses a hosted sandbox setup and verifies the expanded card before activation", async () => {
    expect(stripeTestMandateConfiguration(env)).toBe(
      env.REPLENISHMENT_STRIPE_TEST_METHOD_CONFIGURATION,
    );
    expect(
      stripeTestMandateConfiguration({ ...env, STRIPE_MODE: "live" }),
    ).toBeNull();
    const stripe = fakeStripe();
    await expect(
      openStripeTestMandate(
        mandate,
        env.REPLENISHMENT_STRIPE_TEST_METHOD_CONFIGURATION,
        stripe.clients,
      ),
    ).resolves.toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(stripe.openCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "setup",
        customer,
        payment_method_configuration:
          env.REPLENISHMENT_STRIPE_TEST_METHOD_CONFIGURATION,
      }),
      { idempotencyKey: `riway-test-mandate-checkout-${mandate}` },
    );
    await expect(
      reconcileStripeTestMandate(hosted, stripe.clients),
    ).resolves.toBe("authorized");
    expect(stripe.rpc).toHaveBeenCalledWith(
      "apply_test_replenishment_setup",
      expect.objectContaining({
        p_id: mandate,
        p_outcome: "authorized",
        p_customer: customer,
        p_method: method,
      }),
    );
  });

  it("uses the reserved exact order, confirm/off-session and an attempt idempotency key", async () => {
    const stripe = fakeStripe();
    await expect(
      runStripeTestReplenishment(stripe.clients, env),
    ).resolves.toEqual({ reserved: 1, checked: 1, failed: 0 });
    expect(stripe.createIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 500,
        currency: "php",
        off_session: true,
        confirm: true,
        payment_method: method,
      }),
      { idempotencyKey: `riway-test-renewal-charge-${attempt}` },
    );
    expect(stripe.rpc).toHaveBeenCalledWith(
      "apply_test_replenishment_payment",
      expect.objectContaining({
        p_attempt: attempt,
        p_order: order,
        p_status: "succeeded",
        p_received: 500,
        p_live: false,
      }),
    );
  });

  it("records the same intent when authentication is required and cancels it for safe customer recovery", async () => {
    const stripe = fakeStripe();
    stripe.createIntent.mockResolvedValueOnce({
      ...canonicalIntent,
      status: "requires_action",
      amount_received: 0,
    });
    await expect(
      runStripeTestReplenishment(stripe.clients, env),
    ).resolves.toMatchObject({ checked: 1, failed: 0 });
    expect(stripe.cancelIntent).toHaveBeenCalledWith(
      intentId,
      { cancellation_reason: "abandoned" },
      {
        idempotencyKey: `riway-test-renewal-cancel-${attempt}`,
      },
    );
    expect(
      stripe.rpc.mock.calls
        .filter(([n]) => n === "apply_test_replenishment_payment")
        .map(([, args]) => args?.p_status),
    ).toEqual(["requires_action", "canceled"]);
    const second = fakeStripe();
    second.retrieveIntent.mockResolvedValueOnce({
      ...canonicalIntent,
      livemode: true,
    });
    await expect(
      reconcileStripeTestRenewal(intentId, "evt_fixture", second.clients),
    ).rejects.toThrow("does not match");
    expect(second.rpc).not.toHaveBeenCalled();
  });
});
