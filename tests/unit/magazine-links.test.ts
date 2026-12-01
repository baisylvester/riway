import { expect, it } from "vitest";
import { magazineLocation } from "@/lib/magazine-links";
import { allowsMagazineAttribution } from "@/lib/consent";

it("builds only approved market shop and product paths with fixed first-party attribution", () => {
  expect(
    magazineLocation("autumn-edition", {
      destination: "shop",
      productSlug: null,
    }),
  ).toBe(
    "/shop?utm_source=riway_magazine&utm_medium=app&utm_campaign=autumn-edition",
  );
  expect(
    magazineLocation("spring-edition", {
      destination: "product",
      productSlug: "synthetic-product",
    }),
  ).toBe(
    "/shop/synthetic-product?utm_source=riway_magazine&utm_medium=app&utm_campaign=spring-edition",
  );
  expect(
    magazineLocation("evil/?to=//example.invalid", {
      destination: "shop",
      productSlug: null,
    }),
  ).toBe("/shop");
  expect(
    magazineLocation("valid-code", {
      destination: "product",
      productSlug: "//example.invalid",
    }),
  ).toBe("/shop");
  expect(magazineLocation("valid-code", null)).toBe("/shop");
});
it("counts only navigations with analytics consent and ignores prefetches", () => {
  expect(allowsMagazineAttribution(new Headers())).toBe(false);
  expect(
    allowsMagazineAttribution(
      new Headers({ cookie: "riway-consent=v1.a0.m1" }),
    ),
  ).toBe(false);
  expect(
    allowsMagazineAttribution(
      new Headers({
        cookie: "riway-consent=v1.a1.m0",
        "sec-fetch-dest": "document",
      }),
    ),
  ).toBe(true);
  expect(
    allowsMagazineAttribution(
      new Headers({
        cookie: "riway-consent=v1.a1.m0",
        "next-router-prefetch": "1",
      }),
    ),
  ).toBe(false);
  expect(
    allowsMagazineAttribution(
      new Headers({
        cookie: "riway-consent=v1.a1.m0",
        "sec-purpose": "prefetch;prerender",
      }),
    ),
  ).toBe(false);
  expect(
    allowsMagazineAttribution(
      new Headers({
        cookie: "riway-consent=v1.a1.m0",
        "sec-fetch-dest": "empty",
      }),
    ),
  ).toBe(false);
});
