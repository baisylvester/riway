import { notFound } from "next/navigation";
import Link from "@/components/localized-link";
import { BonusItems } from "@/components/bonus-items";
import { OrderReturns } from "@/components/order-returns";
import { z } from "zod";
import { requireSession } from "@/lib/data";
import { money } from "@/lib/domain";
import { Reorder } from "@/components/reorder";
import { OrderPayment } from "@/components/order-payment";
import { stripeReadiness } from "@/lib/stripe-config";
import { xenditReadiness } from "@/lib/xendit-config";
import { catalogueChannel, eligibleChannels } from "@/lib/xendit-channels";
import { asMarket } from "@/lib/domain";
import { orderFulfilmentSchema, orderStatusLabels } from "@/lib/fulfilment";
import { FulfilmentTimeline } from "@/components/fulfilment-timeline";
import { CourierTestShipment } from "@/components/courier-test-shipment";
import { orderCancellationSchema } from "@/lib/cancellation";
import { CancelOrderForm } from "@/components/cancel-order-form";
import { TrackPurchase } from "@/components/commerce-tracking";
import { fulfilmentSnapshotSchema } from "@/lib/checkout-fulfilment";
import { billingDocumentList, billingPageIndex } from "@/lib/billing-documents";
import { BillingDocuments } from "@/components/billing-documents";
import { testTaxSnapshot } from "@/lib/test-checkout-tax";
import { Ui } from "@/components/locale-provider";
export const metadata = { title: "Order details" };
export default async function Order({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ payment?: string; documents?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const returned = query?.payment === "return";
  if (!z.uuid().safeParse(id).success) notFound();
  const { client, user } = await requireSession();
  const { data: o } = await client
    .from("orders")
    .select("*,order_items(*)")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!o) notFound();
  const tax = testTaxSnapshot.safeParse(o.checkout_tax_snapshot);
  const paidOrRefunded = ["paid", "refunded"].includes(o.payment_status);
  const documents = paidOrRefunded
    ? await client.rpc("order_billing_documents", {
        p_order: id,
        p_staff: false,
        p_page: billingPageIndex(query?.documents),
      })
    : null;
  const billing = billingDocumentList.safeParse(documents?.data);
  const schedule =
    o.payment_status === "paid"
      ? await client.rpc("replenishment_options", { p_order: id })
      : null;
  const stripe = await client.rpc("stripe_checkout_status", { p_order: id });
  const xendit = await client.rpc("xendit_payment_status", { p_order: id });
  const gateway = !xendit.error && xendit.data ? "xendit" : "stripe";
  const payment = gateway === "xendit" ? xendit : stripe;
  const sandboxRenewal =
    gateway === "stripe" && stripe.data?.testRenewal === true;
  const unpaid =
    o.status === "awaiting_payment" && o.payment_status === "pending";
  const market = asMarket(o.market);
  const selectedFulfilment = fulfilmentSnapshotSchema.safeParse(
    o.checkout_fulfilment,
  );
  const xenditConfig = xenditReadiness();
  const canStartXendit =
    unpaid && !stripe.error && !stripe.data && !xendit.error && !xendit.data;
  // Other channels the customer may switch to, if this order is still open.
  const switchable =
    unpaid && xenditConfig.enabled && (gateway === "xendit" || canStartXendit)
      ? eligibleChannels(
          market,
          await client
            .rpc("xendit_checkout_channels", {
              p_market: market,
              p_live: xendit.data?.livemode ?? xenditConfig.livemode,
            })
            .then((r) => (Array.isArray(r.data) ? (r.data as string[]) : [])),
          Number(o.total_minor),
        ).map((c) => ({ code: c.code, label: c.label }))
      : [];
  // Delivery progress appears once payment is confirmed; a missing or
  // unexpected response simply omits it rather than breaking the order page.
  const fulfilment =
    o.payment_status === "paid"
      ? orderFulfilmentSchema.safeParse(
          (await client.rpc("order_fulfilment", { p_order: id })).data,
        )
      : null;
  // Cancellation state; a missing or unexpected response omits the section.
  const cancellation = ["awaiting_payment", "cancelled"].includes(o.status)
    ? orderCancellationSchema.safeParse(
        (await client.rpc("order_cancellation", { p_order: id })).data,
      )
    : null;
  return (
    <div className="panel">
      <h2>Order {id.slice(0, 8).toUpperCase()}</h2>
      <BonusItems items={o.bonus_items} />
      {paidOrRefunded && <OrderReturns orderId={id} />}
      {selectedFulfilment.success &&
        selectedFulfilment.data.method === "collection" && (
          <aside className="notice">
            <h3>Service-centre collection</h3>
            <p>
              {selectedFulfilment.data.name}: {selectedFulfilment.data.line1},{" "}
              {selectedFulfilment.data.city},{" "}
              {selectedFulfilment.data.postalCode}
            </p>
            <p className="content-body">
              {selectedFulfilment.data.instructions}
            </p>
            <p>
              Wait for the ready-for-collection status before collecting your
              order.
            </p>
          </aside>
        )}
      <p>
        <span className="status">
          {orderStatusLabels[o.status] ?? o.status}
        </span>{" "}
        Payment: {o.payment_status}
      </p>
      {fulfilment?.success && fulfilment.data.orderId === id && (
        <FulfilmentTimeline fulfilment={fulfilment.data} />
      )}
      <CourierTestShipment order={id} market={asMarket(o.market)} />
      {o.order_items.map(
        (i: {
          id: string;
          product_name: string;
          quantity: number;
          unit_minor: number;
          discount_minor?: number;
          net_minor?: number;
        }) => (
          <div key={i.id} className="order-row">
            <span>
              {i.product_name} × {i.quantity}
            </span>
            <span>
              {money(i.net_minor ?? i.unit_minor * i.quantity, o.currency)}
              {!!i.discount_minor && (
                <small> · Discount {money(i.discount_minor, o.currency)}</small>
              )}
            </span>
          </div>
        ),
      )}
      {!!o.discount_minor && (
        <p>
          Subtotal {money(o.subtotal_minor, o.currency)} · Discount{" "}
          {money(o.discount_minor, o.currency)}
        </p>
      )}
      <p className="price">Total {money(o.total_minor, o.currency)}</p>
      {tax.success && (
        <p>
          <Ui id="checkoutTestTaxIncluded" />{" "}
          {money(tax.data.taxMinor, tax.data.currency)}
        </p>
      )}
      {billing.success && (
        <BillingDocuments list={billing.data} href={`/account/orders/${id}`} />
      )}
      {/* Conversion is reported only from the server-verified paid state. */}
      {o.payment_status === "paid" && (
        <TrackPurchase
          orderId={id}
          currency={o.currency}
          valueMinor={Number(o.total_minor)}
          items={o.order_items
            .filter((i: { product_id: string | null }) => i.product_id)
            .map(
              (i: {
                product_id: string;
                product_name: string;
                quantity: number;
                unit_minor: number;
              }) => ({
                id: i.product_id,
                name: i.product_name,
                quantity: i.quantity,
                priceMinor: i.unit_minor,
              }),
            )}
        />
      )}
      {o.payment_status !== "paid" && o.status === "awaiting_payment" && (
        <p>
          Your order is awaiting payment confirmation. Returning from checkout
          does not confirm payment.
        </p>
      )}
      {sandboxRenewal && unpaid && (
        <p className="notice">
          Stripe sandbox renewal payment is being reconciled. Check this order’s
          status before trying again.
        </p>
      )}
      <OrderPayment
        orderId={id}
        gateway={gateway}
        phase={payment.data?.phase}
        mode={payment.data?.livemode}
        channel={
          gateway === "xendit"
            ? (catalogueChannel(market, payment.data?.channel)?.label ??
              payment.data?.channel)
            : stripe.data?.payNow === true
              ? "PayNow"
              : undefined
        }
        expiresAt={gateway === "xendit" ? payment.data?.expiresAt : undefined}
        returned={returned}
        channels={switchable}
        startXendit={canStartXendit}
        enabled={
          (gateway === "xendit"
            ? xenditConfig.enabled
            : stripeReadiness().enabled) &&
          unpaid &&
          !sandboxRenewal
        }
      />
      {cancellation?.success && cancellation.data.orderId === id && (
        <CancelOrderForm cancellation={cancellation.data} />
      )}
      {o.payment_status === "paid" &&
        ["paid", "fulfilling"].includes(o.status) && (
          <p className="muted">
            Need to cancel a paid order? Contact RIWAY support before it is
            dispatched.
          </p>
        )}
      {schedule?.data && (
        <Link href={`/account/replenishment?start=${id}`}>
          Start a replenishment schedule
        </Link>
      )}
      <Reorder
        items={o.order_items
          .filter((i: { product_id: string | null }) => i.product_id)
          .map((i: { product_id: string; quantity: number }) => ({
            productId: i.product_id,
            quantity: i.quantity,
          }))}
      />
    </div>
  );
}
