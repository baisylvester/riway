import Link from "@/components/localized-link";
import { notFound } from "next/navigation";
import { session } from "@/lib/data";
import { asMarket, money } from "@/lib/domain";
import { courierTrackingView } from "@/lib/courier-test";
import { orderFulfilmentSchema, orderStatusLabels } from "@/lib/fulfilment";
import { FulfilmentTimeline } from "./fulfilment-timeline";
import { FulfilmentForm } from "./fulfilment-form";
import { CancelOrderForm } from "./cancel-order-form";
import { orderCancellationSchema } from "@/lib/cancellation";
import { fulfilmentSnapshotSchema } from "@/lib/checkout-fulfilment";
import { BonusItems } from "./bonus-items";
import { OrderReturns } from "./order-returns";
import { CourierTestShipmentPanel } from "./courier-test-shipment";

type Address = Partial<
  Record<
    "full_name" | "phone" | "line1" | "city" | "postal_code" | "country",
    string
  >
>;
type Line = {
  product_name: string;
  quantity: number;
  net_minor: number | null;
};

// Staff order view. Row-level security limits the order to market
// administrators and operations staff; the fulfilment RPC rechecks that scope.
export async function OrderFulfilmentAdmin({ orderId }: { orderId: string }) {
  const { client } = await session();
  const { data: order, error } = await client
    .from("orders")
    .select(
      "id,market,currency,total_minor,status,payment_status,created_at,address,checkout_fulfilment,bonus_items,order_items(product_name,quantity,net_minor)",
    )
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw Error("Order unavailable");
  if (!order) notFound();
  const [result, tracking] = await Promise.all([
    client.rpc("order_fulfilment", { p_order: orderId }),
    client.rpc("courier_test_tracking", { p_order: orderId, p_staff: true }),
  ]);
  const fulfilment = orderFulfilmentSchema.safeParse(result.data);
  const courier = courierTrackingView.safeParse(tracking.data);
  const cancellation = ["awaiting_payment", "cancelled"].includes(order.status)
    ? orderCancellationSchema.safeParse(
        (await client.rpc("order_cancellation", { p_order: orderId })).data,
      )
    : null;
  const address = (order.address ?? {}) as Address;
  const selected = fulfilmentSnapshotSchema.safeParse(
    order.checkout_fulfilment,
  );
  return (
    <>
      <div className="admin-actions">
        <h1>Order {order.id.slice(0, 8).toUpperCase()}</h1>
        <Link className="return-link" href="/admin/orders">
          ← All orders
        </Link>
      </div>
      <div className="two-column">
        <div className="panel stack">
          <BonusItems items={order.bonus_items} />
          {["paid", "refunded"].includes(order.payment_status) && (
            <OrderReturns orderId={orderId} staff />
          )}
          <p>
            <span className="status">
              {orderStatusLabels[order.status] ?? order.status}
            </span>{" "}
            Payment: {order.payment_status} · Market {order.market}
          </p>
          {(order.order_items as Line[]).map((line, index) => (
            <div key={index} className="order-row">
              <span>
                {line.product_name} × {line.quantity}
              </span>
              <span>
                {line.net_minor === null
                  ? ""
                  : money(line.net_minor, order.currency)}
              </span>
            </div>
          ))}
          <p className="price">
            Total {money(order.total_minor, order.currency)}
          </p>
          <h3>
            {selected.success && selected.data.method === "collection"
              ? "Customer selected collection"
              : "Deliver to"}
          </h3>
          {selected.success && selected.data.method === "collection" && (
            <div className="notice">
              <p>
                {selected.data.name} · Centre revision {selected.data.revision}
              </p>
              <p>{selected.data.instructions}</p>
            </div>
          )}
          <address style={{ fontStyle: "normal", overflowWrap: "anywhere" }}>
            {address.full_name}
            <br />
            {address.line1}
            <br />
            {address.city} {address.postal_code} · {address.country}
            <br />
            {address.phone}
          </address>
        </div>
        <div className="stack">
          <Link href={`/admin/billing?order=${orderId}`}>
            Order billing documents
          </Link>
          {courier.success && (
            <CourierTestShipmentPanel
              order={orderId}
              market={asMarket(order.market)}
              state={courier.data}
              staff
            />
          )}
          {cancellation?.success && cancellation.data.orderId === orderId && (
            <CancelOrderForm cancellation={cancellation.data} staff />
          )}
          {fulfilment.success ? (
            <>
              <FulfilmentTimeline fulfilment={fulfilment.data} />
              {courier.success &&
              courier.data.issue &&
              fulfilment.data.status !== "paid" ? (
                <p className="notice">
                  {courier.data.issue.status === "returned"
                    ? "The carrier returned this parcel. Review the return before taking further action."
                    : "Dispatch and delivery are on hold pending a new carrier update."}
                </p>
              ) : (
                <FulfilmentForm
                  key={fulfilment.data.status}
                  fulfilment={fulfilment.data}
                />
              )}
            </>
          ) : (
            <p className="notice">
              {result.error?.code === "42501"
                ? "Market administrator or operations access with verified MFA is required to fulfil this order."
                : "Order fulfilment is unavailable. Fulfilment setup may be pending."}
            </p>
          )}
        </div>
      </div>
    </>
  );
}
