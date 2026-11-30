"use client";
import {
  amountEligible,
  channelGroups,
  type ChannelGroup,
  type XenditChannel,
} from "@/lib/xendit-channels";
import type { PaymentSelection } from "@/lib/domain";
import type { UiKey } from "@/lib/ui-dictionaries";
import { payNowAmountEligible } from "@/lib/paynow";
import { useUi } from "./locale-provider";

export type Gateway = "stripe" | "xendit";

const paymentCopy = {
  CARDS: { label: "paymentCard", instructions: "paymentCardInstructions" },
  EWALLET: {
    label: "paymentWallet",
    instructions: "paymentWalletInstructions",
  },
  QR: { label: "paymentQr", instructions: "paymentQrInstructions" },
  ONLINE_BANKING: {
    label: "paymentOnlineBanking",
    instructions: "paymentBankInstructions",
  },
  FPX: { label: "paymentFpx", instructions: "paymentFpxInstructions" },
} satisfies Record<ChannelGroup, { label: UiKey; instructions: UiKey }>;

/** Gateway → method → bank selection. Amount filtering here is display only;
 * the server re-checks channel, amount and routing before any payment. */
export function PaymentMethodPicker({
  gateways,
  channels,
  totalMinor,
  value,
  onChange,
  disabled,
  payNow = false,
}: {
  gateways: Gateway[];
  channels: XenditChannel[];
  totalMinor: number;
  value: {
    gateway: Gateway;
    group: ChannelGroup | null;
    channel: string | null;
  };
  onChange: (next: {
    gateway: Gateway;
    group: ChannelGroup | null;
    channel: string | null;
  }) => void;
  disabled?: boolean;
  payNow?: boolean;
}) {
  const t = useUi();
  const usable = channels.filter((c) => amountEligible(c, totalMinor));
  const groups = [...new Set(usable.map((c) => c.group))];
  const inGroup = usable.filter((c) => c.group === value.group);
  const group = value.group ? channelGroups[value.group] : null;
  const copy = value.group ? paymentCopy[value.group] : null;
  return (
    <fieldset className="stack payment-choice" disabled={disabled}>
      <legend>{t("paymentLegend")}</legend>
      {gateways.length > 1 && (
        <div
          role="radiogroup"
          aria-label={t("paymentGateway")}
          className="stack"
        >
          {gateways.map((g) => (
            <label key={g} className="checkbox">
              <input
                type="radio"
                name="gateway"
                value={g}
                checked={value.gateway === g}
                onChange={() =>
                  onChange({ gateway: g, group: null, channel: null })
                }
              />
              <span>
                {g === "stripe" && payNow
                  ? "Stripe"
                  : t(g === "stripe" ? "paymentStripe" : "paymentXendit")}
              </span>
            </label>
          ))}
        </div>
      )}
      {value.gateway === "stripe" && payNow && (
        <div
          role="radiogroup"
          aria-label={t("paymentMethod")}
          className="stack"
        >
          <label className="checkbox">
            <input
              type="radio"
              name="stripeMethod"
              value="standard"
              checked={value.channel !== "paynow"}
              onChange={() =>
                onChange({ gateway: "stripe", group: null, channel: null })
              }
            />
            <span>{t("paymentStripe")}</span>
          </label>
          <label className="checkbox">
            <input
              type="radio"
              name="stripeMethod"
              value="paynow"
              disabled={!payNowAmountEligible(totalMinor)}
              checked={value.channel === "paynow"}
              onChange={() =>
                onChange({ gateway: "stripe", group: null, channel: "paynow" })
              }
            />
            <span>PayNow</span>
          </label>
          {value.channel === "paynow" && (
            <p className="small muted">{t("paymentQrInstructions")}</p>
          )}
        </div>
      )}
      {value.gateway === "xendit" &&
        (groups.length ? (
          <>
            <div
              role="radiogroup"
              aria-label={t("paymentMethod")}
              className="stack"
            >
              {groups.map((g) => (
                <label key={g} className="checkbox">
                  <input
                    type="radio"
                    name="paymentGroup"
                    value={g}
                    checked={value.group === g}
                    onChange={() => {
                      const options = usable.filter((c) => c.group === g);
                      onChange({
                        gateway: "xendit",
                        group: g,
                        // Single-option methods need no second choice.
                        channel:
                          !channelGroups[g].bankSelection &&
                          options.length === 1
                            ? options[0].code
                            : null,
                      });
                    }}
                  />
                  <span>{t(paymentCopy[g].label)}</span>
                </label>
              ))}
            </div>
            {group &&
              copy &&
              (group.bankSelection ? (
                <label>
                  {t("paymentBank")}
                  <select
                    name="paymentChannel"
                    required
                    value={value.channel ?? ""}
                    onChange={(e) =>
                      onChange({ ...value, channel: e.target.value || null })
                    }
                  >
                    <option value="">{t("paymentChooseBank")}</option>
                    {inGroup.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                inGroup.length > 1 && (
                  <label>
                    {t(copy.label)}
                    <select
                      name="paymentChannel"
                      required
                      value={value.channel ?? ""}
                      onChange={(e) =>
                        onChange({ ...value, channel: e.target.value || null })
                      }
                    >
                      <option value="">{t("paymentChoose")}</option>
                      {inGroup.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )
              ))}
            {copy && <p className="small muted">{t(copy.instructions)}</p>}
          </>
        ) : (
          <p className="small muted">{t("paymentNoMethod")}</p>
        ))}
    </fieldset>
  );
}

export function selectionPayload(value: {
  gateway: Gateway;
  channel: string | null;
}): PaymentSelection | null {
  if (value.gateway === "stripe")
    return value.channel === "paynow"
      ? { gateway: "stripe", method: "paynow" }
      : { gateway: "stripe" };
  return value.channel ? { gateway: "xendit", channel: value.channel } : null;
}

export function allowedPaymentRedirect(href: string, origin: string) {
  const url = new URL(href, origin);
  return url.origin === origin ||
    (url.protocol === "https:" &&
      !url.port &&
      [
        "checkout.stripe.com",
        "checkout.xendit.co",
        "checkout-staging.xendit.co",
        "xen.to",
        "dev.xen.to",
      ].includes(url.hostname))
    ? url.href
    : null;
}
