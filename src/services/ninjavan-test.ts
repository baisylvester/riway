import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Market } from "@/lib/domain";
import { marketSchema } from "@/lib/domain";
import { courierStatus, courierTracking } from "@/lib/courier-test";
import { limitedBytes } from "@/lib/request-body";

const endpoint = "https://api-sandbox.ninjavan.co/sg";
const productionDatabase = "skiimthwadramxdzhgoy.supabase.co";
export const courierWaybillLimit = 524288;
const contact = z.object({
  name: z.string().trim().min(2).max(80),
  phone_number: z.string().regex(/^\+[1-9][0-9]{7,14}$/),
  email: z.email().endsWith("@example.invalid").optional(),
  address: z.object({
    address1: z.string().trim().min(3).max(120),
    address2: z.string().trim().max(120).optional(),
    country: marketSchema,
    city: z.string().trim().max(80).optional(),
    state: z.string().trim().max(80).optional(),
    area: z.string().trim().max(80).optional(),
    postcode: z.string().trim().min(3).max(12),
  }),
});
const fixturesSchema = z.partialRecord(
  marketSchema,
  z.object({ from: contact, to: contact }),
);
const transportConfiguration = z.object({
  id: z.string().trim().min(8).max(300),
  secret: z.string().min(16).max(500),
  databaseUrl: z.url().refine((url) => {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      /^[a-z0-9]{20}\.supabase\.co$/.test(parsed.hostname) &&
      parsed.hostname !== productionDatabase &&
      parsed.origin === url
    );
  }),
  databaseKey: z.string().min(16),
});
type Transport = z.infer<typeof transportConfiguration>;

function testConfiguration(
  env: Record<string, string | undefined> = process.env,
) {
  return transportConfiguration.safeParse({
    id: env.NINJAVAN_TEST_CLIENT_ID,
    secret: env.NINJAVAN_TEST_CLIENT_SECRET,
    databaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    databaseKey: env.SUPABASE_SERVICE_ROLE_KEY,
  });
}

function contactFixtures(env: Record<string, string | undefined>) {
  try {
    return fixturesSchema.parse(JSON.parse(env.NINJAVAN_TEST_CONTACTS ?? "{}"));
  } catch {
    return {};
  }
}

export function ninjaVanTestAvailable(
  market: Market,
  env: Record<string, string | undefined> = process.env,
) {
  if (env.NINJAVAN_TEST_ENABLED !== "true" || !testConfiguration(env).success)
    return false;
  const fixture = contactFixtures(env)[market];
  return (
    fixture?.from.address.country === market &&
    fixture.to.address.country === market
  );
}

function courierDatabase(config: Transport) {
  return createClient(config.databaseUrl, config.databaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
type Database = ReturnType<typeof courierDatabase>;

const tokenBody = z.object({
  access_token: z.string().min(10).max(5000),
  expires_in: z
    .number()
    .int()
    .positive()
    .max(7 * 24 * 3600),
  token_type: z.string().toLowerCase().pipe(z.literal("bearer")),
});
const cachedToken = z.object({
  ciphertext: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
});
type Bearer = { value: string; expiresAt: number };
const tokenRequests = new Map<string, Promise<Bearer>>();

function sealToken(token: string, key: Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString(
    "base64url",
  );
}

function unsealToken(ciphertext: string, key: Buffer) {
  const bytes = Buffer.from(ciphertext, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    cipher.update(bytes.subarray(28)),
    cipher.final(),
  ]).toString("utf8");
}

async function readJson(response: Response) {
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(
      await limitedBytes(response, 64 * 1024),
    ),
  );
}

async function providerFetch(
  path: string,
  init: RequestInit = {},
  fetcher: typeof fetch = fetch,
) {
  return fetcher(endpoint + path, {
    ...init,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
}

async function getToken(
  config: Transport,
  database: Database,
  rejected?: string,
  fetcher: typeof fetch = fetch,
) {
  const hash = createHmac("sha256", config.secret)
    .update(`riway-ninjavan-test-client:${config.id}`)
    .digest("hex");
  const cryptoKey = createHmac("sha256", config.secret)
    .update("riway-ninjavan-test-token/v1")
    .digest();
  const current = tokenRequests.get(hash);
  if (current) {
    const token = await current;
    if (token.value !== rejected && token.expiresAt > Date.now() + 300000)
      return token;
  }
  // A persistent encrypted cache is shared between Worker isolates. The
  // in-flight promise only consolidates simultaneous calls within one isolate.
  const load = (async () => {
    const stored = await database.rpc("read_courier_test_oauth", {
      p_hash: hash,
    });
    if (stored.error) throw Error("Courier token cache unavailable.");
    const previous = cachedToken.safeParse(stored.data);
    if (previous.success) {
      const token = unsealToken(previous.data.ciphertext, cryptoKey);
      if (token !== rejected)
        return { value: token, expiresAt: Date.parse(previous.data.expiresAt) };
    }
    const response = await providerFetch(
      "/2.0/oauth/access_token",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: config.id,
          client_secret: config.secret,
          grant_type: "client_credentials",
        }),
      },
      fetcher,
    );
    if (!response.ok) throw Error("Courier sandbox authorization unavailable.");
    const token = tokenBody.parse(await readJson(response));
    const expiresAt = Date.now() + token.expires_in * 1000;
    const saved = await database.rpc("write_courier_test_oauth", {
      p_hash: hash,
      p_ciphertext: sealToken(token.access_token, cryptoKey),
      p_expiry: new Date(expiresAt).toISOString(),
    });
    if (saved.error) throw Error("Courier token could not be stored.");
    return { value: token.access_token, expiresAt };
  })();
  tokenRequests.set(hash, load);
  try {
    return await load;
  } finally {
    if (tokenRequests.get(hash) === load) tokenRequests.delete(hash);
  }
}

async function requestClient(config: Transport, database: Database) {
  const first = await getToken(config, database);
  return async (path: string, method: string, payload?: unknown) => {
    const send = ({ value }: Bearer) =>
      providerFetch(path, {
        method,
        headers: {
          Authorization: `Bearer ${value}`,
          ...(payload ? { "Content-Type": "application/json" } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      });
    const response = await send(first);
    if (response.status !== 401) return response;
    await response.body?.cancel();
    return send(await getToken(config, database, first.value));
  };
}

const orderResponse = z.object({
  tracking_number: courierTracking,
  requested_tracking_number: z.string(),
  reference: z.object({ merchant_order_number: z.string() }),
});
const booking = z.discriminatedUnion("state", [
  z.object({ state: z.literal("waiting") }),
  z.object({ state: z.literal("accepted") }),
  z.object({
    state: z.literal("submit"),
    payload: z
      .object({
        requested_tracking_number: z.string().regex(/^[A-Z0-9]{9}$/),
        reference: z.object({ merchant_order_number: z.string() }),
      })
      .passthrough(),
  }),
]);

export async function bookNinjaVanTestShipment(
  order: string,
  actor: string,
  market: Market,
  kg: number,
) {
  if (!ninjaVanTestAvailable(market))
    throw Error("Courier test booking is disabled.");
  const config = testConfiguration().data!;
  const fixture = contactFixtures(process.env)[market]!;
  const database = courierDatabase(config);
  const request = await requestClient(config, database);
  const date = new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Singapore",
  }).formatToParts(new Date(Date.now() + 48 * 3600000));
  const deliveryDate = ["year", "month", "day"]
    .map((part) => date.find((x) => x.type === part)?.value)
    .join("-");
  const prepared = await database.rpc("prepare_courier_test_shipment", {
    p_order: order,
    p_actor: actor,
    p_payload: {
      service_type: "Parcel",
      service_level: "Standard",
      ...fixture,
      parcel_job: {
        is_pickup_required: false,
        delivery_start_date: deliveryDate,
        dimensions: { weight: kg },
      },
    },
  });
  if (prepared.error) throw Error("Courier shipment could not be reserved.");
  const attempt = booking.parse(prepared.data);
  if (attempt.state !== "submit") return attempt.state;
  const response = await request("/4.2/orders", "POST", attempt.payload);
  if (!response.ok) {
    const error = await readJson(response).catch(() => null);
    if (String(error?.error?.code) === "109201") return "waiting";
    throw Error("Ninja Van did not confirm the sandbox shipment.");
  }
  const facts = orderResponse.parse(await readJson(response));
  if (
    facts.reference.merchant_order_number !== `RWY-TEST-${order}` ||
    facts.requested_tracking_number !==
      attempt.payload.requested_tracking_number
  )
    throw Error("Courier sandbox response reference mismatch.");
  const bound = await database.rpc("bind_courier_test_shipment", {
    p_order: order,
    p_requested: facts.requested_tracking_number,
    p_tracking: facts.tracking_number,
  });
  if (bound.error) throw Error("Verified tracking ID could not be stored.");
  return "accepted";
}

export async function operateNinjaVanTestShipment(
  order: string,
  market: Market,
  operation: "waybill" | "cancel",
) {
  if (!ninjaVanTestAvailable(market))
    throw Error("Courier test operations are disabled.");
  const config = testConfiguration().data!;
  const database = courierDatabase(config);
  const request = await requestClient(config, database);
  const claim = await database.rpc("claim_courier_test_operation", {
    p_order: order,
    p_operation: operation,
  });
  if (claim.error) throw Error("Courier operation could not be reserved.");
  if (claim.data === null) return "waiting";
  const tracking = encodeURIComponent(courierTracking.parse(claim.data));
  if (operation === "cancel") {
    const cancelled = await request(`/2.2/orders/${tracking}`, "DELETE");
    if (!cancelled.ok)
      throw Error("Courier cancellation needs reconciliation.");
    await cancelled.body?.cancel();
    return "submitted";
  }
  const waybill = await request(
    `/2.0/reports/waybill?tid=${tracking}&hide_shipper_details=1`,
    "GET",
  );
  if (
    !waybill.ok ||
    !/^application\/pdf\b/i.test(waybill.headers.get("content-type") ?? "")
  )
    throw Error("Courier waybill needs reconciliation.");
  const pdf = Buffer.from(await limitedBytes(waybill, courierWaybillLimit));
  if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-")
    throw Error("The courier response was not a PDF.");
  const stored = await database.rpc("store_courier_test_waybill", {
    p_order: order,
    p_tracking: claim.data,
    p_pdf: pdf.toString("base64"),
  });
  if (stored.error) throw Error("Verified waybill could not be stored.");
  return "stored";
}

const callbackPayload = z.object({
  tracking_id: courierTracking,
  shipper_order_ref_no: z.string().max(160).nullish(),
  timestamp: z
    .string()
    .transform((value) => value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"))
    .pipe(z.iso.datetime({ offset: true })),
  status: z.string().trim().min(1).max(120),
  event: z.string().trim().max(150).optional(),
  is_parcel_on_rts_leg: z.boolean().optional(),
});

export function verifyNinjaVanTestEvent(
  raw: Uint8Array,
  signature: string,
  secret: string,
) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(signature))
    throw Error("Invalid courier signature.");
  const expected = createHmac("sha256", secret).update(raw).digest();
  if (!timingSafeEqual(Buffer.from(signature, "base64"), expected))
    throw Error("Invalid courier signature.");
  const event = callbackPayload.parse(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)),
  );
  const item = event.event || event.status;
  let state: z.infer<typeof courierStatus> | null = null;
  if (item === "Cancelled") state = "cancelled";
  else if (
    item === "Returned to Sender" ||
    (event.is_parcel_on_rts_leg && item.startsWith("Delivered"))
  )
    state = "returned";
  else if (
    event.is_parcel_on_rts_leg ||
    item.endsWith("Return to Sender Initiated")
  )
    state = "returning";
  else if (
    item === "Pending Pickup" ||
    item === "Pending Pickup, Shipper Dropoff"
  )
    state = "ready";
  else if (
    /^(Picked Up|Arrived at (Origin|Transit|Destination) Hub|In Transit)/.test(
      item,
    )
  )
    state = "in_transit";
  else if (item === "On Vehicle for Delivery") state = "out_for_delivery";
  else if (/^(Pickup|Delivery) Exception/.test(item))
    state = "delivery_exception";
  else if (item === "Delivered" || item.startsWith("Delivered, "))
    state = "delivered";
  const reference = event.shipper_order_ref_no?.match(/^RWY-TEST-(.+)$/)?.[1];
  const order = z.uuid().safeParse(reference);
  return state
    ? {
        order: order.success ? order.data : null,
        tracking: event.tracking_id,
        state,
        timestamp: event.timestamp,
      }
    : null;
}

export function ninjaVanTestWebhookAvailable() {
  return testConfiguration().success;
}

export async function saveNinjaVanTestEvent(
  event: NonNullable<ReturnType<typeof verifyNinjaVanTestEvent>>,
) {
  const config = testConfiguration().data!;
  const result = await courierDatabase(config).rpc("apply_courier_test_event", {
    p_order: event.order,
    p_tracking: event.tracking,
    p_status: event.state,
    p_at: event.timestamp,
  });
  if (result.error)
    throw Error("Verified courier delivery event could not be stored.");
}
