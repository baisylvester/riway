import { z } from "zod";
import type { Market } from "./domain";
import { enabledLocales, isLocale, type Locale } from "./locales";

export const magazineCode = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/);
export const magazineProductSlug = z
  .string()
  .max(120)
  .regex(/^[a-z0-9-]+$/);
export const magazineDestination = z.discriminatedUnion("destination", [
  z.object({ destination: z.literal("shop"), productSlug: z.null() }),
  z.object({
    destination: z.literal("product"),
    productSlug: magazineProductSlug,
  }),
]);
export const staffMagazineLink = z.object({
  id: z.uuid(),
  code: magazineCode,
  destination: z.enum(["shop", "product"]),
  productSlug: magazineProductSlug.nullable(),
  approvalReference: z.string(),
  approvedAt: z.iso.datetime({ offset: true }),
  withdrawn: z.boolean(),
  redirects30Days: z.number().int().nonnegative().optional(),
});

export function magazineLocale(lang: unknown, market: Market): Locale {
  return isLocale(lang) && enabledLocales(market).includes(lang) ? lang : "en";
}

export function magazineHref(
  code: string,
  market: Market,
  locale: Locale = "en",
) {
  const query = new URLSearchParams({ market });
  if (locale !== "en") query.set("lang", locale);
  return `/magazine/${code}?${query}`;
}

export function magazineLocation(code: unknown, target: unknown) {
  const approvedCode = magazineCode.safeParse(code);
  const destination = magazineDestination.safeParse(target);
  if (!approvedCode.success || !destination.success) return "/shop";
  const path =
    destination.data.destination === "product"
      ? `/shop/${destination.data.productSlug}`
      : "/shop";
  const tags = new URLSearchParams({
    utm_source: "riway_magazine",
    utm_medium: "app",
    utm_campaign: approvedCode.data,
  });
  return `${path}?${tags}`;
}
