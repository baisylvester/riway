import { z } from "zod";
import Link from "@/components/localized-link";
import { BillingDocuments } from "@/components/billing-documents";
import { StaffActionForm } from "@/components/staff-action-form";
import {
  billingKinds,
  billingPageIndex,
  staffBillingDocuments,
} from "@/lib/billing-documents";
import { session } from "@/lib/data";
import { money } from "@/lib/domain";
import { testTaxSnapshot } from "@/lib/test-checkout-tax";
import { recordBillingDocument } from "./actions";

export const metadata = { title: "Billing documents" };

function RecordFields({
  order,
  mode,
}: {
  order: string;
  mode: "live" | "test";
}) {
  return (
    <>
      <input name="order" type="hidden" value={order} />
      <input name="mode" type="hidden" value={mode} />
      <label>
        Issuer <input name="issuer" required minLength={2} maxLength={120} />
      </label>
      <label>
        Issued document number <input name="number" required maxLength={80} />
      </label>
      <label>
        Issue date <input name="issuedOn" type="date" required />
      </label>
      <label>
        Document total{" "}
        <input name="total" inputMode="decimal" required maxLength={18} />
      </label>
      <label>
        Tax included in document total{" "}
        <input name="tax" inputMode="decimal" required maxLength={18} />
      </label>
      <label>
        Finance approval reference{" "}
        <input name="approval" required minLength={5} maxLength={160} />
      </label>
      <label>
        Issued PDF{" "}
        <input name="pdf" type="file" accept="application/pdf,.pdf" required />
      </label>
      <label className="checkbox">
        <input name="confirmed" type="checkbox" required />
        <span>
          I reviewed the issued PDF against this order, its payment mode, and
          the approved financial amounts.
        </span>
      </label>
    </>
  );
}

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ order?: string; documents?: string }>;
}) {
  const query = await searchParams;
  const order = z.uuid().safeParse(query.order);
  const { client } = await session();
  const [context, taxContext] = order.success
    ? await Promise.all([
        client.rpc("order_billing_documents", {
          p_order: order.data,
          p_staff: true,
          p_page: billingPageIndex(query.documents),
        }),
        client.rpc("staff_order_checkout_tax", { p_order: order.data }),
      ])
    : [null, null];
  const list = staffBillingDocuments.safeParse(context?.data);
  const tax = testTaxSnapshot.safeParse(taxContext?.data);
  const paid = list.success && list.data.paymentLivemode !== null;
  const mode = list.success && list.data.paymentLivemode ? "live" : "test";
  return (
    <div className="stack">
      <h1>Billing documents</h1>
      <Link href="/admin/billing/tax">Manage sandbox tax policies</Link>
      <p>
        Attach invoices, receipts, and credit notes already issued through the
        approved finance process. PDFs up to 512 KiB become available privately
        in the customer’s order.
      </p>
      <form className="admin-actions" method="get">
        <label>
          Order ID{" "}
          <input
            name="order"
            required
            maxLength={36}
            defaultValue={order.success ? order.data : ""}
          />
        </label>
        <button className="button button-outline">Find order</button>
      </form>
      {query.order && (!order.success || !list.success || context?.error) && (
        <p className="notice">
          Order billing is unavailable. Check the order ID and your market
          access.
        </p>
      )}
      {order.success && list.success && !context?.error && (
        <>
          <p>
            Order {order.data} · {list.data.market} ·{" "}
            {money(list.data.totalMinor, list.data.currency)}
            {paid && (mode === "live" ? " · Live payment" : " · Test payment")}
          </p>
          {tax.success && !taxContext?.error && (
            <p>
              Included tax (test) {money(tax.data.taxMinor, tax.data.currency)}{" "}
              · Policy {tax.data.version}
            </p>
          )}
          <BillingDocuments
            list={list.data}
            href={`/admin/billing?order=${order.data}`}
            staffOrder={order.data}
          />
          {!paid && (
            <p className="notice">
              Reconcile the original payment before recording a billing
              document.
            </p>
          )}
          {paid && (
            <details className="panel">
              <summary>Record an issued invoice or receipt</summary>
              <StaffActionForm
                action={recordBillingDocument}
                submit="Publish approved invoice or receipt"
              >
                <label>
                  Document type
                  <select name="kind" defaultValue="invoice">
                    <option value="invoice">Invoice</option>
                    <option value="receipt">Receipt</option>
                  </select>
                </label>
                <RecordFields order={order.data} mode={mode} />
              </StaffActionForm>
            </details>
          )}
          {paid &&
            list.data.originals.length > 0 &&
            list.data.refunds.length > 0 && (
              <details className="panel">
                <summary>Record an issued credit note</summary>
                <StaffActionForm
                  action={recordBillingDocument}
                  submit="Publish approved credit note"
                >
                  <input name="kind" type="hidden" value="credit_note" />
                  <label>
                    Settled refund
                    <select name="refund" required defaultValue="">
                      <option value="" disabled>
                        Choose a settled refund
                      </option>
                      {list.data.refunds.map((refund) => (
                        <option key={refund.id} value={refund.id}>
                          {money(refund.amountMinor, list.data.currency)} ·{" "}
                          {refund.id.slice(0, 8)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Original billing document
                    <select name="original" required defaultValue="">
                      <option value="" disabled>
                        Choose the original document
                      </option>
                      {list.data.originals.map((doc) => (
                        <option key={doc.id} value={doc.id}>
                          {billingKinds[doc.kind]} {doc.number} · {doc.issuer}
                        </option>
                      ))}
                    </select>
                  </label>
                  <RecordFields order={order.data} mode={mode} />
                </StaffActionForm>
              </details>
            )}
          <Link href={`/admin/returns?order=${order.data}`}>
            View returns and refunds
          </Link>
        </>
      )}
    </div>
  );
}
