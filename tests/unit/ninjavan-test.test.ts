import { createHmac } from "node:crypto";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  ninjaVanTestAvailable,
  verifyNinjaVanTestEvent,
} from "@/services/ninjavan-test";

const key = "local-courier-signature-fixture";
const reference = "88000000-0000-4000-8000-000000000003";
const tracking = "NINJATEST001";

function signed(status: string, returning = false) {
  const raw = Buffer.from(
    JSON.stringify({
      tracking_id: tracking,
      shipper_order_ref_no: `RWY-TEST-${reference}`,
      timestamp: "2026-11-30T11:18:20+0800",
      status,
      is_parcel_on_rts_leg: returning,
    }),
  );
  return {
    raw,
    signature: createHmac("sha256", key).update(raw).digest("base64"),
  };
}

it("verifies the provider's raw body, normalizes timezone offsets and ignores unrecognized events", () => {
  const ready = signed("Pending Pickup");
  expect(verifyNinjaVanTestEvent(ready.raw, ready.signature, key)).toEqual({
    state: "ready",
    order: reference,
    tracking,
    timestamp: "2026-11-30T11:18:20+08:00",
  });
  expect(() =>
    verifyNinjaVanTestEvent(
      Buffer.concat([ready.raw, Buffer.from("\n")]),
      ready.signature,
      key,
    ),
  ).toThrow("Invalid courier signature");
  expect(() => verifyNinjaVanTestEvent(ready.raw, "invalid", key)).toThrow(
    "Invalid courier signature",
  );
  const unrelated = signed("Parcel Measurements Update");
  expect(
    verifyNinjaVanTestEvent(unrelated.raw, unrelated.signature, key),
  ).toBeNull();
});

it("distinguishes a return shipment from delivery to the customer", () => {
  const delivery = signed("Delivered, Received by Customer");
  const returned = signed("Delivered, Received by Customer", true);
  expect(
    verifyNinjaVanTestEvent(delivery.raw, delivery.signature, key)?.state,
  ).toBe("delivered");
  expect(
    verifyNinjaVanTestEvent(returned.raw, returned.signature, key)?.state,
  ).toBe("returned");
});

it("enables outgoing courier calls only for an approved synthetic market on an isolated project", () => {
  const fixture = {
    name: "Sandbox parcel",
    phone_number: "+6500000000",
    email: "courier@example.invalid",
    address: {
      address1: "Synthetic office address",
      country: "SG",
      postcode: "000000",
    },
  };
  const env = {
    NINJAVAN_TEST_ENABLED: "true",
    NINJAVAN_TEST_CLIENT_ID: "synthetic-id-fixture",
    NINJAVAN_TEST_CLIENT_SECRET: key,
    NINJAVAN_TEST_CONTACTS: JSON.stringify({
      SG: { from: fixture, to: fixture },
    }),
    NEXT_PUBLIC_SUPABASE_URL: "https://cccccccccccccccccccc.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-courier-fixture-key",
  };
  expect(ninjaVanTestAvailable("SG", env)).toBe(true);
  expect(ninjaVanTestAvailable("PH", env)).toBe(false);
  expect(
    ninjaVanTestAvailable("SG", {
      ...env,
      NEXT_PUBLIC_SUPABASE_URL: "https://skiimthwadramxdzhgoy.supabase.co",
    }),
  ).toBe(false);
  expect(
    ninjaVanTestAvailable("SG", { ...env, NINJAVAN_TEST_ENABLED: "false" }),
  ).toBe(false);
});
