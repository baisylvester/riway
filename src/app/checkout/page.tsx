import { currentMarket, session } from "@/lib/data";
import { GuestCheckout } from "@/components/guest-checkout";
import { authProvider } from "@/lib/auth-config";
import { centreSchema } from "@/lib/checkout-fulfilment";
import { db } from "@/lib/supabase/server";
import { Checkout } from "@/components/checkout";
import { stripeReadiness } from "@/lib/stripe-config";
import { xenditReadiness } from "@/lib/xendit-config";
import { eligibleChannels } from "@/lib/xendit-channels";
import { Ui } from "@/components/locale-provider";
import { localizedTitle } from "@/lib/locale-server";
import { addressSchema } from "@/lib/domain";
import { z } from "zod";

const savedAddress = addressSchema.extend({ id: z.uuid() });

export const generateMetadata = () =>
  localizedTitle("Checkout review", "checkoutTitle");
export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const market = await currentMarket();
  const { client, user } = await session();
  const assistantHandoff = !!user && (await searchParams).from === "assistant";
  const publicClient = await db();
  const [centresResult, addressResult] = await Promise.all([
    publicClient
      .from("service_centres")
      .select(
        "id,market,name,line1,city,postal_code,instructions,active,revision",
      )
      .eq("market", market)
      .eq("active", true)
      .order("name"),
    assistantHandoff && user
      ? client
          .from("addresses")
          .select("id,full_name,phone,line1,city,postal_code,country")
          .eq("user_id", user.id)
          .eq("country", market)
          .order("created_at", { ascending: false })
          .limit(20)
      : null,
  ]);
  const centres = centreSchema.array().safeParse(centresResult.data);
  const addresses = savedAddress.array().safeParse(addressResult?.data);
  const readiness = xenditReadiness();
  const stripe = stripeReadiness();
  let channels: ReturnType<typeof eligibleChannels> = [];
  if (readiness.enabled) {
    // Only channels a RIWAY admin enabled for this market (after confirming
    // them in the Xendit dashboard) and that Xendit documents for the country.
    const enabled = await (
      await db()
    )
      .rpc("xendit_checkout_channels", {
        p_market: market,
        p_live: readiness.livemode,
      })
      .then(
        (r) => (Array.isArray(r.data) ? (r.data as string[]) : []),
        () => [],
      );
    channels = eligibleChannels(market, enabled);
  }
  return (
    <section className="section page-section">
      <span className="eyebrow">
        <Ui id="checkoutEyebrow" />
      </span>
      <h1>
        <Ui id="checkoutTitle" />
      </h1>
      {!user && authProvider() === "supabase" && <GuestCheckout />}
      <Checkout
        market={market}
        assistantHandoff={assistantHandoff}
        savedAddresses={addresses.success ? addresses.data : []}
        centres={centres.success ? centres.data : []}
        payment={{
          ...stripe,
          payNow: market === "SG" && stripe.payNow === true,
        }}
        xendit={{
          enabled: readiness.enabled && channels.length > 0,
          message: readiness.message,
          termsVersion: readiness.termsVersion,
          channels,
        }}
      />
    </section>
  );
}
