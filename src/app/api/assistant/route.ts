import { catalogue, session, currentMarket } from "@/lib/data";
import { sameOrigin, failure } from "@/lib/http";
import { limitedText } from "@/lib/request-body";
import { enabledLocales } from "@/lib/locales";
import {
  assistantRequestSchema,
  assistantSourceSchema,
  isAssistantRateError,
  restrictedQuestion,
  selectCandidates,
} from "@/lib/product-assistant";
import {
  assistantConfiguration,
  chooseApprovedSources,
} from "@/services/approved-content-assistant";
import {
  assistantShoppingAction,
  shoppingCommand,
  shoppingProductKey,
  type AssistantShoppingAction,
} from "@/lib/assistant-shopping";
import { cartItemSchema, eligibility, markets } from "@/lib/domain";

const reply = (
  message: string,
  sources: unknown[] = [],
  shopping?: AssistantShoppingAction,
) =>
  Response.json(
    { message, sources, handoff: "/support", shopping },
    { headers: { "Cache-Control": "private, no-store" } },
  );
export async function POST(request: Request) {
  if (!sameOrigin(request)) return failure("Invalid request origin.", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return failure("JSON required.", 415);
  let body: string;
  try {
    body = await limitedText(request, 4096);
  } catch {
    return failure("Question is too long.", 413);
  }
  const parsed = assistantRequestSchema.safeParse(
    (() => {
      try {
        return JSON.parse(body);
      } catch {
        return null;
      }
    })(),
  );
  if (!parsed.success) return failure("Check the question and consent.");
  const { client, user } = await session();
  if (!user) return failure("Sign in to use the assistant.", 401);
  const v = parsed.data;
  if (v.mode === "order") {
    const { data, error } = await client
      .from("orders")
      .select("id,status,payment_status,created_at")
      .eq("id", v.orderId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) return failure("Order support is unavailable.", 503);
    if (!data) return failure("Order unavailable.", 404);
    return reply(
      `Your order is ${data.status.replaceAll("_", " ")}. Payment status: ${data.payment_status}. Open the order for current delivery and collection details.`,
      [
        {
          id: data.id,
          title: "Your order",
          text: "Order details are retrieved directly from your account and are not sent to an AI provider.",
          url: `/account/orders/${data.id}`,
        },
      ],
    );
  }
  if (restrictedQuestion(v.question))
    return reply(
      "I can help with approved product information and orders, but cannot give medical advice or therapeutic recommendations. Please consult a qualified healthcare professional for health questions. RIWAY support can help with approved product labels.",
    );
  const shopping = shoppingCommand(v.question);
  if (shopping?.kind === "checkout")
    return reply("Preparing checkout from your bag.", [], shopping);
  if (shopping?.kind === "add") {
    if (!cartItemSchema.shape.quantity.safeParse(shopping.quantity).success)
      return reply("Choose a quantity from 1 to 24.");
    const market = await currentMarket();
    const data = await catalogue().catch(() => null);
    if (!data)
      return failure("The catalogue is unavailable. Please try again.", 503);
    const key = shoppingProductKey(shopping.product);
    const matches = data.products.filter(
      (product) =>
        product.status === "published" &&
        (shoppingProductKey(product.name) === key ||
          shoppingProductKey(product.slug) === key),
    );
    if (matches.length !== 1)
      return reply(
        "Enter the exact product name from the shop so I can find the right item.",
      );
    const product = matches[0];
    const offer = data.offers.find(
      (entry) => entry.product_id === product.id && entry.market === market,
    );
    if (
      !offer ||
      !eligibility(offer, true, true).allowed ||
      offer.currency !== markets[market].currency
    )
      return reply(
        "This product is unavailable for ordering in your selected market.",
      );
    const limit = Math.min(24, offer.max_quantity);
    if (shopping.quantity > limit)
      return reply(`You can order up to ${limit} of this item.`);
    const action = assistantShoppingAction.safeParse({
      kind: "add",
      productId: product.id,
      name: product.name,
      quantity: shopping.quantity,
      limit,
      checkout: shopping.checkout,
    });
    if (!action.success)
      return failure("This product is unavailable for ordering.", 503);
    return reply("Preparing your selection.", [], action.data);
  }
  const config = assistantConfiguration();
  if (!config.enabled && !config.sandbox)
    return failure(
      "The product assistant is awaiting provider configuration. Please contact RIWAY support.",
      503,
    );
  const market = await currentMarket();
  const locale =
    v.locale && enabledLocales(market).includes(v.locale) ? v.locale : "en";
  const { data, error } = await client
    .rpc("assistant_sources", {
      p_market: market,
      p_locale: locale,
    })
    .abortSignal(request.signal);
  if (error) {
    const rateLimited = isAssistantRateError(error);
    return failure(
      rateLimited
        ? "The request limit was reached. Please try later."
        : "Approved information is unavailable. Please try later or contact RIWAY support.",
      rateLimited ? 429 : 503,
    );
  }
  const result = assistantSourceSchema.array().safeParse(data);
  if (!result.success)
    return failure("Approved information is unavailable.", 503);
  const candidates = selectCandidates(v.question, result.data, locale);
  if (!candidates.sources.length)
    return reply(
      "I could not find approved information for this question. Please contact RIWAY support.",
    );
  try {
    const selected = config.sandbox
      ? candidates.sources.slice(0, 3)
      : await chooseApprovedSources(
          candidates.sources,
          candidates.terms,
          fetch,
          request.signal,
        );
    return reply(
      selected.length
        ? config.sandbox
          ? "These passages come from synthetic sandbox reference content."
          : selected[0].locale !== locale
            ? "I found relevant RIWAY-approved passages in English."
            : "Here are relevant passages from RIWAY-approved information."
        : "I could not confirm an approved answer. Please contact RIWAY support.",
      selected,
    );
  } catch {
    return failure(
      "The assistant could not confirm an answer. Please try again or contact RIWAY support.",
      503,
    );
  }
}
