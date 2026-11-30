import Link from "@/components/localized-link";
import {
  billingKinds,
  billingPageSize,
  type BillingDocumentList,
} from "@/lib/billing-documents";
import { money } from "@/lib/domain";
import { StaffActionForm } from "./staff-action-form";
import { withdrawBillingDocument } from "@/app/admin/billing/actions";

export function BillingDocuments({
  list,
  href,
  staffOrder,
}: {
  list: BillingDocumentList;
  href: string;
  staffOrder?: string;
}) {
  const pageLink = (page: number) =>
    `${href}${href.includes("?") ? "&" : "?"}documents=${page}`;
  return (
    <section className="panel stack" id="billing-documents">
      <h2>Billing documents</h2>
      {!list.documents.length && <p>No documents on this page.</p>}
      {list.documents.map((doc) => (
        <article className="stack" key={doc.id}>
          <h3>
            {billingKinds[doc.kind]} {doc.number}
          </h3>
          <p className="small">
            {doc.issuer} · {doc.issuedOn} ·{" "}
            {money(doc.totalMinor, doc.currency)}
            {" · Tax "}
            {money(doc.taxMinor, doc.currency)}
            {!doc.livemode && " · Test payment"}
            {doc.withdrawn && " · Customer access withdrawn"}
          </p>
          <a
            className="text-link"
            href={`/api/account/billing-documents/${doc.id}${staffOrder ? "?view=staff" : ""}`}
          >
            Download {billingKinds[doc.kind].toLowerCase()} {doc.number} PDF
          </a>
          {staffOrder && !doc.withdrawn && (
            <details>
              <summary>Withdraw customer access</summary>
              <StaffActionForm
                action={withdrawBillingDocument}
                submit="Withdraw publication"
              >
                <input name="order" type="hidden" value={staffOrder} />
                <input name="id" type="hidden" value={doc.id} />
                <label>
                  Withdrawal approval reference
                  <input
                    name="reference"
                    required
                    minLength={5}
                    maxLength={160}
                  />
                </label>
                <label className="checkbox">
                  <input name="confirmed" type="checkbox" required />
                  <span>
                    I confirm removal of customer access for this document and
                    its attached credit notes.
                  </span>
                </label>
              </StaffActionForm>
            </details>
          )}
        </article>
      ))}
      {(list.total > billingPageSize || list.page > 0) && (
        <nav aria-label="Billing document pages" className="tab-links">
          {list.page > 0 && (
            <Link href={pageLink(list.page)}>Previous page</Link>
          )}
          <span>Page {list.page + 1}</span>
          {(list.page + 1) * billingPageSize < list.total && (
            <Link href={pageLink(list.page + 2)}>Next page</Link>
          )}
        </nav>
      )}
    </section>
  );
}
