import { z } from "zod";
import { cartItemSchema } from "./domain";

export const assistantCheckoutPath = "/checkout?from=assistant";

export const assistantShoppingAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("checkout") }),
  cartItemSchema.extend({
    kind: z.literal("add"),
    name: z.string().min(1).max(120),
    limit: cartItemSchema.shape.quantity,
    checkout: z.boolean(),
  }),
]);
export type AssistantShoppingAction = z.infer<typeof assistantShoppingAction>;

const quantities = [
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];

export function shoppingCommand(question: string) {
  const text = question
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "")
    .replace(/^(?:(?:can|could|would) you )?(?:please )?/i, "");
  if (
    /^(?:(?:take me to|go to|open|start|continue to|prepare) (?:my )?)?check ?out$/i.test(
      text,
    )
  )
    return { kind: "checkout" } as const;

  const match =
    /^(?:i (?:want|would like) to )?(add|order|buy|purchase) (.+)$/i.exec(text);
  if (!match) return null;
  const checkout =
    /(?:\s+and\s+(?:(?:take me to|go to|open|start|continue to|prepare)\s+)?check ?out)$/i;
  const checkoutRequested = checkout.test(match[2]);
  const items = match[2]
    .replace(checkout, "")
    .replace(/\s+(?:to|into) (?:my |the )?(?:bag|cart)$/i, "")
    .trim();
  const count =
    /^(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:of\s+)?(.+)$/i.exec(
      items,
    );
  const words = count ? quantities.indexOf(count[1].toLowerCase()) : -1;
  const quantity = count ? (words >= 0 ? words + 1 : Number(count[1])) : 1;
  const product = (count?.[2] ?? items).replace(
    /^(?:"([^"]+)"|“([^”]+)”)$/,
    "$1$2",
  );
  return {
    kind: "add",
    product,
    quantity,
    checkout: !/^add$/i.test(match[1]) || checkoutRequested,
  } as const;
}

export function shoppingProductKey(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}
