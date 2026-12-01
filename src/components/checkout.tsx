"use client";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import Link from "@/components/localized-link";
import { UiLinks, useUi } from "@/components/locale-provider";
import type { UiKey } from "@/lib/ui-dictionaries";
import { useStore } from "./store-provider";
import { markets, type addressSchema, type Market } from "@/lib/domain";
import type { z } from "zod";
import {
  commerceQuoteSchema,
  quoteFingerprint,
  quoteSelection,
  type CommerceQuote,
} from "@/lib/commerce-checkout";
import { CheckoutQuote } from "./checkout-quote";
import { TrackBeginCheckout } from "./commerce-tracking";
import { MembershipConsentFields } from "./membership-consent";
import {
  PaymentMethodPicker,
  allowedPaymentRedirect,
  selectionPayload,
  type Gateway,
} from "./payment-method";
import type { ChannelGroup, XenditChannel } from "@/lib/xendit-channels";
import { payNowAmountEligible } from "@/lib/paynow";
import type {
  CheckoutFulfilment,
  ServiceCentre,
} from "@/lib/checkout-fulfilment";

const addressFields = [
  { name: "full_name", label: "checkoutName", autocomplete: "name" },
  { name: "phone", label: "checkoutPhone", autocomplete: "tel" },
  { name: "line1", label: "checkoutStreet", autocomplete: "address-line1" },
  { name: "city", label: "checkoutCity", autocomplete: "address-level2" },
  { name: "postal_code", label: "checkoutPostal", autocomplete: "postal-code" },
] as const;

type SavedAddress = z.infer<typeof addressSchema> & { id: string };

export function Checkout({
  market,
  centres = [],
  assistantHandoff = false,
  savedAddresses = [],
  payment = {
    enabled: false,
    mode: "disabled",
    message: "Online ordering is not yet available.",
  },
  xendit = { enabled: false, message: "", channels: [] },
}: {
  market: Market;
  centres?: ServiceCentre[];
  assistantHandoff?: boolean;
  savedAddresses?: SavedAddress[];
  payment?: {
    enabled: boolean;
    mode: string;
    message: string;
    termsVersion?: string;
    payNow?: boolean;
  };
  xendit?: {
    enabled: boolean;
    message: string;
    termsVersion?: string;
    channels: XenditChannel[];
  };
}) {
  const t = useUi();
  const gateways: Gateway[] = [
    ...(payment.enabled ? (["stripe"] as const) : []),
    ...(xendit.enabled ? (["xendit"] as const) : []),
  ];
  const enabled = gateways.length > 0;
  const termsVersion = payment.enabled
    ? payment.termsVersion
    : xendit.termsVersion;
  const [method, setMethod] = useState<{
    gateway: Gateway;
    group: ChannelGroup | null;
    channel: string | null;
  }>({ gateway: gateways[0] ?? "stripe", group: null, channel: null });
  const statusId = useId();
  const attempt = useRef({ payload: "", key: "" });
  const { items, ready } = useStore(),
    [message, setMessage] = useState<
      { key: UiKey } | { english: string } | null
    >(null),
    [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [fulfilment, setFulfilment] = useState<CheckoutFulfilment>({
    method: "delivery",
  });
  const [savedAddressId, setSavedAddressId] = useState(
    savedAddresses.length === 1 ? savedAddresses[0].id : "",
  );
  const savedAddress = savedAddresses.find(
    (address) => address.id === savedAddressId,
  );
  const centre =
    fulfilment.method === "collection"
      ? centres.find((c) => c.id === fulfilment.centreId)
      : undefined;
  const [quoted, setQuoted] = useState<{
    fingerprint: string;
    quote: CommerceQuote;
  } | null>(null);
  const quoteRequest = useRef(0);
  const fingerprint = quoteFingerprint(market, items, code, fulfilment);
  const currentQuote =
    quoted?.fingerprint === fingerprint ? quoted.quote : null;
  async function review() {
    const sequence = ++quoteRequest.current;
    const selected = quoteSelection(market, items, code, fulfilment);
    const selectedFingerprint = JSON.stringify(selected);
    setBusy(true);
    setMessage(null);
    setQuoted(null);
    try {
      const response = await fetch("/api/checkout/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(selected),
      });
      const body = await response.json();
      if (sequence !== quoteRequest.current) return;
      if (!response.ok) {
        if (response.status === 401)
          setMessage({ key: "checkoutReviewSignIn" });
        else if (body.error?.code === "quote_unavailable")
          setMessage({ key: "checkoutReviewRefused" });
        else if (typeof body.error?.message === "string")
          setMessage({ english: body.error.message });
        else setMessage({ key: "checkoutReviewError" });
        return;
      }
      const result = commerceQuoteSchema.safeParse(body);
      if (!result.success || result.data.market !== market) {
        setMessage({ key: "checkoutReviewInvalid" });
        return;
      }
      setQuoted({ fingerprint: selectedFingerprint, quote: result.data });
      setMessage({ key: "checkoutReviewReady" });
    } catch {
      if (sequence === quoteRequest.current) {
        setQuoted(null);
        setMessage({ key: "checkoutReviewUnavailable" });
      }
    } finally {
      if (sequence === quoteRequest.current) setBusy(false);
    }
  }
  const startQuote = useEffectEvent(() => void review());
  const startedQuote = useRef(false);
  useEffect(() => {
    if (!assistantHandoff || !ready || !items.length || startedQuote.current)
      return;
    startedQuote.current = true;
    startQuote();
  }, [assistantHandoff, ready, items.length]);

  async function submit(form: HTMLFormElement) {
    if (enabled && !currentQuote) {
      await review();
      return;
    }
    const selection = enabled ? selectionPayload(method) : undefined;
    if (selection === null) {
      setMessage({ key: "checkoutChoosePayment" });
      return;
    }
    if (
      selection?.gateway === "stripe" &&
      selection.method === "paynow" &&
      (!payment.payNow ||
        !currentQuote ||
        !payNowAmountEligible(currentQuote.totalMinor))
    ) {
      setMessage({ key: "checkoutChoosePayment" });
      return;
    }
    setBusy(true);
    const f = new FormData(form);
    try {
      const address = Object.fromEntries(
        addressFields.map(({ name }) => [name, f.get(name)]),
      );
      const payload = {
        market,
        items,
        fulfilment,
        address: {
          ...address,
          ...(centre
            ? {
                line1: centre.line1,
                city: centre.city,
                postal_code: centre.postal_code,
              }
            : {}),
          country: market,
        },
        terms: f.get("terms") === "on",
        termsVersion,
        promotionCode: quoteSelection(market, items, code).promotionCode,
        quoteHash: currentQuote?.quoteHash,
        membershipConsent: currentQuote?.membership
          ? {
              ruleId: currentQuote.membership.ruleId,
              termsVersion: currentQuote.membership.termsVersion,
              codeVersion: currentQuote.membership.codeVersion,
              accepted: f.get("membershipConsent") === "on",
            }
          : undefined,
      };
      // The payment choice is not part of the order: changing the method or
      // bank reuses the same order instead of creating a second one.
      const fingerprint = JSON.stringify(payload);
      if (attempt.current.payload !== fingerprint)
        attempt.current = { payload: fingerprint, key: crypto.randomUUID() };
      const r = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          payment: selection,
          idempotencyKey: attempt.current.key,
        }),
      });
      const d = await r.json();
      if (r.ok && typeof d.url === "string") {
        const href = allowedPaymentRedirect(d.url, window.location.origin);
        if (href) {
          window.location.assign(href);
          return;
        }
      }
      setMessage(
        typeof d.error?.message === "string"
          ? { english: d.error.message }
          : { key: "checkoutPaymentUnconfirmed" },
      );
      if (enabled && r.status === 409) setQuoted(null);
    } catch {
      setMessage({ key: "checkoutUnreachable" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      aria-describedby={statusId}
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (!assistantHandoff) void submit(event.currentTarget);
      }}
      className="two-column"
    >
      <TrackBeginCheckout
        currency={markets[market].currency}
        items={items.map((i) => ({
          id: i.productId,
          name: "",
          quantity: i.quantity,
        }))}
      />
      <div className="panel stack">
        <h2>{t("checkoutDeliveryDetails")}</h2>
        {assistantHandoff && savedAddresses.length > 0 && (
          <label>
            Saved address
            <select
              value={savedAddress?.id ?? ""}
              onChange={(event) => setSavedAddressId(event.target.value)}
            >
              <option value="">Enter new details</option>
              {savedAddresses.map((address) => (
                <option key={address.id} value={address.id}>
                  {address.line1} · {address.city}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t("checkoutReceive")}
          <select
            value={fulfilment.method}
            onChange={(e) => {
              setQuoted(null);
              setFulfilment(
                e.target.value === "collection" && centres.length
                  ? { method: "collection", centreId: centres[0].id }
                  : { method: "delivery" },
              );
            }}
          >
            <option value="delivery">{t("checkoutDelivery")}</option>
            {centres.length > 0 && (
              <option value="collection">{t("checkoutCollection")}</option>
            )}
          </select>
        </label>
        {fulfilment.method === "collection" && (
          <>
            <label>
              {t("checkoutCentre")}
              <select
                value={fulfilment.centreId}
                onChange={(e) => {
                  setQuoted(null);
                  setFulfilment({
                    method: "collection",
                    centreId: e.target.value,
                  });
                }}
              >
                {centres.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.city}
                  </option>
                ))}
              </select>
            </label>
            {centre && (
              <div className="notice">
                <p>
                  {centre.name}: {centre.line1}, {centre.city},{" "}
                  {centre.postal_code}
                </p>
                <p className="content-body">{centre.instructions}</p>
                <p>{t("checkoutCollectionPayment")}</p>
              </div>
            )}
          </>
        )}
        <p className="muted small">
          {payment.mode === "disabled" ? (
            t("checkoutDisabled")
          ) : (
            <span lang="en">{payment.message}</span>
          )}
          {xendit.enabled && (
            <>
              {" "}
              <span lang="en">{xendit.message}</span>
            </>
          )}
        </p>
        <div className="form-grid">
          {addressFields
            .filter(
              ({ name }) =>
                fulfilment.method === "delivery" ||
                ["full_name", "phone"].includes(name),
            )
            .map(({ name, label, autocomplete }) => (
              <label key={name} className={name === "line1" ? "full" : ""}>
                {t(label)}
                <input
                  key={savedAddress?.id ?? "new"}
                  aria-describedby={message ? statusId : undefined}
                  name={name}
                  defaultValue={savedAddress?.[name]}
                  required
                  autoComplete={autocomplete}
                  maxLength={name === "line1" ? 200 : 100}
                />
              </label>
            ))}
          <label>
            {t("checkoutCountry")}
            <input readOnly value={markets[market].name} />
          </label>
        </div>
      </div>
      <aside className="panel stack">
        <h2>{t("checkoutOrderReview")}</h2>
        <p>
          {t(
            items.length === 1 ? "checkoutSelectionOne" : "checkoutSelections",
            { count: items.length },
          )}
        </p>
        <label>
          {t("checkoutVoucher")}
          <input
            name="promotionCode"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            maxLength={40}
            disabled={busy}
            autoComplete="off"
          />
        </label>
        <p className="small muted">{t("checkoutVoucherLimit")}</p>
        <button
          type="button"
          className="button button-outline"
          disabled={busy || !items.length}
          onClick={() => void review()}
        >
          {t("checkoutReviewTotal")}
        </button>
        {currentQuote && <CheckoutQuote quote={currentQuote} />}
        {currentQuote?.membership && (
          <MembershipConsentFields
            key={currentQuote.quoteHash}
            qualification={currentQuote.membership}
          />
        )}
        {enabled && currentQuote && (
          <PaymentMethodPicker
            gateways={gateways}
            channels={xendit.channels}
            totalMinor={currentQuote.totalMinor}
            payNow={payment.payNow}
            value={method}
            onChange={setMethod}
            disabled={busy}
          />
        )}
        {!currentQuote && quoted && (
          <p className="notice">{t("checkoutChanged")}</p>
        )}
        <div className="notice">
          {t(enabled ? "checkoutReadyNotice" : "checkoutClosedNotice")}{" "}
          <span lang="en">No approved therapeutic claims.</span>
        </div>
        {(!assistantHandoff || enabled) && (
          <label className="checkbox">
            <input name="terms" type="checkbox" required />
            <span>
              {enabled ? (
                <UiLinks
                  id="checkoutConsent"
                  links={{
                    terms: (
                      <Link href="/legal/terms">{t("checkoutTerms")}</Link>
                    ),
                    conduct: (
                      <Link href="/legal/conduct">{t("checkoutConduct")}</Link>
                    ),
                  }}
                />
              ) : (
                t("checkoutDraftConsent")
              )}
            </span>
          </label>
        )}
        {(!assistantHandoff || enabled) && (
          <button
            className="button"
            type={assistantHandoff ? "button" : "submit"}
            disabled={
              busy || !items.length || (assistantHandoff && !currentQuote)
            }
            onClick={
              assistantHandoff
                ? (event) => {
                    const form = event.currentTarget.form;
                    if (form?.reportValidity()) void submit(form);
                  }
                : undefined
            }
          >
            {busy
              ? t("checkoutChecking")
              : !enabled
                ? t("checkoutCheck")
                : method.gateway === "xendit"
                  ? t("checkoutContinueXendit")
                  : t("checkoutContinueStripe")}
          </button>
        )}
        <p id={statusId} role="status">
          {message &&
            ("key" in message ? (
              t(message.key)
            ) : (
              <span lang="en">{message.english}</span>
            ))}
        </p>
      </aside>
    </form>
  );
}
