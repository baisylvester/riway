import { expect, it } from "vitest";
import { magazineLocation } from "@/lib/magazine-links";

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
