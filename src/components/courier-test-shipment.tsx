import {
  manageCourierTestShipment,
  reconcileCourierTestShipment,
} from "@/app/admin/courier-test-actions";
import { StaffActionForm } from "@/components/staff-action-form";
import { session } from "@/lib/data";
import type { Market } from "@/lib/domain";
import { courierTrackingView } from "@/lib/courier-test";
import { ninjaVanTestAvailable } from "@/services/ninjavan-test";

const labels = {
  ready: "Ready for pickup",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivery_exception: "Delivery needs attention",
  returning: "Returning to sender",
  returned: "Returned to sender",
  cancelled: "Cancelled by carrier",
  delivered: "Delivered",
};

export async function CourierTestShipment({
  order,
  market,
  staff = false,
}: {
  order: string;
  market: Market;
  staff?: boolean;
}) {
  const { client } = await session();
  const result = await client.rpc("courier_test_tracking", {
    p_order: order,
    p_staff: staff,
  });
  const parsed = courierTrackingView.safeParse(result.data);
  if (!parsed.success) return null;
  const state = parsed.data;
  const canOperate = staff && ninjaVanTestAvailable(market);
  if (!state.exists && (!state.canBook || !canOperate)) return null;
  return (
    <section className="panel stack">
      <h3>Ninja Van sandbox shipment</h3>
      {state.trackingId && <p>Tracking reference {state.trackingId}</p>}
      {state.exists && (
        <p>
          {state.status
            ? labels[state.status]
            : "Waiting for a verified courier status"}
        </p>
      )}
      {state.events.length > 0 && (
        <ol className="stack">
          {state.events.map((x) => (
            <li key={x.occurredAt + x.status}>
              {labels[x.status]} ·{" "}
              <time dateTime={x.occurredAt}>
                {new Date(x.occurredAt)
                  .toISOString()
                  .slice(0, 16)
                  .replace("T", " ")}{" "}
                UTC
              </time>
            </li>
          ))}
        </ol>
      )}
      {staff && state.reconciliation && (
        <StaffActionForm
          action={reconcileCourierTestShipment}
          submit={
            state.reconciliation.step === "shipped"
              ? "Record sandbox dispatch"
              : "Record sandbox delivery"
          }
        >
          <input name="order" type="hidden" value={order} />
          <input name="step" type="hidden" value={state.reconciliation.step} />
          <input
            name="seenAt"
            type="hidden"
            value={state.reconciliation.seenAt}
          />
          <label className="check">
            <input name="confirmed" type="checkbox" required /> I reviewed the
            carrier event for this test order.
          </label>
        </StaffActionForm>
      )}
      {canOperate && state.canBook && !state.trackingId && (
        <StaffActionForm
          action={manageCourierTestShipment}
          submit={
            state.exists
              ? "Retry this sandbox shipment"
              : "Create sandbox shipment"
          }
        >
          <input name="order" type="hidden" value={order} />
          <input name="operation" type="hidden" value="book" />
          <label>
            Parcel weight in kilograms{" "}
            <input
              name="kg"
              type="number"
              min="0.05"
              max="30"
              step="0.01"
              required
            />
          </label>
          <label className="check">
            <input name="confirmed" type="checkbox" required /> Use the approved
            synthetic shipment details for this market.
          </label>
        </StaffActionForm>
      )}
      {state.waybillAvailable && (
        <a href={`/api/admin/orders/${order}/courier-test-waybill`}>
          Download the sandbox waybill
        </a>
      )}
      {state.waybillRequested && !state.waybillAvailable && (
        <p>Waybill request is awaiting verification.</p>
      )}
      {state.cancellationRequested && state.status !== "cancelled" && (
        <p>Cancellation is awaiting signed confirmation.</p>
      )}
      {canOperate &&
        state.status === "ready" &&
        !state.cancellationRequested && (
          <>
            {!state.waybillRequested && (
              <StaffActionForm
                action={manageCourierTestShipment}
                submit="Request sandbox waybill"
              >
                <input name="order" type="hidden" value={order} />
                <input name="operation" type="hidden" value="waybill" />
                <label className="check">
                  <input name="confirmed" type="checkbox" required /> Request
                  the label for this sandbox shipment.
                </label>
              </StaffActionForm>
            )}
            <StaffActionForm
              action={manageCourierTestShipment}
              submit="Cancel sandbox shipment"
            >
              <input name="order" type="hidden" value={order} />
              <input name="operation" type="hidden" value="cancel" />
              <label className="check">
                <input name="confirmed" type="checkbox" required /> Ask Ninja
                Van to cancel the pending sandbox shipment.
              </label>
            </StaffActionForm>
          </>
        )}
    </section>
  );
}
