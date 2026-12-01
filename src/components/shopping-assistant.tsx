"use client";

import { useRouter } from "next/navigation";
import {
  assistantCheckoutPath,
  type AssistantShoppingAction,
} from "@/lib/assistant-shopping";
import { mergeCart } from "@/lib/domain";
import { localizedHref } from "@/lib/locales";
import { useLocale } from "./locale-provider";
import { ProductAssistant } from "./product-assistant";
import { useStore } from "./store-provider";

export function ShoppingAssistant({ voiceEnabled }: { voiceEnabled: boolean }) {
  const { items, ready, restore } = useStore();
  const { locale } = useLocale();
  const router = useRouter();

  function startCheckout() {
    router.push(localizedHref(assistantCheckoutPath, locale));
  }

  function shop(action: AssistantShoppingAction) {
    if (!ready) return { message: "Your bag is loading. Please try again." };
    if (action.kind === "checkout") {
      if (!items.length)
        return {
          message: "Your bag is empty. Add a product to start checkout.",
        };
      startCheckout();
      return { message: "Opening checkout with your current bag." };
    }

    const existing = items.filter(
      (item) => item.productId.toLowerCase() === action.productId.toLowerCase(),
    );
    if (existing.length > 1)
      return {
        message:
          "Open your bag and combine the duplicate items before continuing.",
      };
    if (!existing.length && items.length >= 30)
      return {
        message: "Your bag is full. Remove an item before adding another.",
      };
    if ((existing[0]?.quantity ?? 0) + action.quantity > action.limit)
      return {
        message: `Your bag can contain up to ${action.limit} of ${action.name}.`,
      };
    restore(
      mergeCart(
        items,
        existing[0]?.productId ?? action.productId,
        action.quantity,
      ),
    );
    if (action.checkout) startCheckout();
    return {
      message: `Added ${action.quantity} × ${action.name} to your bag.`,
      viewBag: true,
    };
  }

  return <ProductAssistant voiceEnabled={voiceEnabled} shop={shop} />;
}
