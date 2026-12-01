"use client";

import { money } from "@/lib/domain";
import type { CommerceQuote } from "@/lib/commerce-checkout";
import { BonusItems } from "./bonus-items";
import { useUi } from "./locale-provider";
export function CheckoutQuote({ quote }: { quote: CommerceQuote }) {
  const t = useUi();
  return (
    <div className="stack" aria-label={t("checkoutTotalLabel")}>
      {quote.fulfilment && (
        <div className="notice">
          {quote.fulfilment.method === "collection" ? (
            <>
              <strong>
                {t("checkoutCollectionName", { name: quote.fulfilment.name })}
              </strong>
              <p>
                {quote.fulfilment.line1}, {quote.fulfilment.city},{" "}
                {quote.fulfilment.postalCode}
              </p>
              <p>{quote.fulfilment.instructions}</p>
              <p>{t("checkoutCollectionFee")}</p>
            </>
          ) : (
            t("checkoutDeliverySummary")
          )}
        </div>
      )}
      {quote.items.map((item) => (
        <div className="order-row" key={item.productId}>
          <span>
            {item.name} × {item.quantity}
            {item.packageOfferId && <small> · {t("checkoutPackage")}</small>}
          </span>
          <span>
            {money(item.netMinor, quote.currency)}
            {item.discountMinor > 0 && (
              <small>
                {" "}
                ·{" "}
                {t("checkoutDiscount", {
                  amount: money(item.discountMinor, quote.currency),
                })}
              </small>
            )}
          </span>
        </div>
      ))}
      <div className="order-row">
        <span>{t("checkoutSubtotal")}</span>
        <span>{money(quote.subtotalMinor, quote.currency)}</span>
      </div>
      <BonusItems items={quote.bonusItems} />
      {quote.refundPolicy && (
        <aside className="notice">
          <h3>
            {t("checkoutRefundTerms", { version: quote.refundPolicy.version })}
          </h3>
          <p className="content-body">{quote.refundPolicy.terms}</p>
        </aside>
      )}
      {quote.promotion && (
        <div className="order-row">
          <span>
            {quote.promotion.name} · {quote.promotion.code}
          </span>
          <span>−{money(quote.discountMinor, quote.currency)}</span>
        </div>
      )}
      {quote.tax && (
        <div className="order-row">
          <span>{t("checkoutTestTaxIncluded")}</span>
          <span>{money(quote.tax.taxMinor, quote.currency)}</span>
        </div>
      )}
      <p className="price">
        {t("checkoutTotal", {
          amount: money(quote.totalMinor, quote.currency),
        })}
      </p>
      <p className="small muted">{t("checkoutRecheck")}</p>
    </div>
  );
}
