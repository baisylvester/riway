import { createHmac, randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rpc: vi.fn(), create: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: db.create }));
import { POST } from "../../src/app/api/webhooks/resend/route";

const signingKey = randomBytes(32);
const message = "89376039-7f7e-4414-9499-b8d68ea21173";
const payload = JSON.stringify({
  type: "email.bounced",
  created_at: "2026-11-30T00:00:00.000Z",
  data: {
    email_id: message,
    to: ["customer@example.invalid"],
    bounce: { type: "Permanent", message: "Private provider details" },
  },
});
function signed(body = payload, patch = "", age = 0) {
  const id = "msg_test_webhook";
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const signature = createHmac("sha256", signingKey)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return new Request("https://example.invalid/api/webhooks/resend", {
    method: "POST",
    headers: {
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": "v1," + signature,
    },
    body: body + patch,
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  for (const [name, value] of Object.entries({
    EMAIL_PROVIDER: "resend",
    EMAIL_DELIVERY_MODE: "test",
    RESEND_API_KEY: "re_synthetic",
    RESEND_WEBHOOK_SECRET: "whsec_" + signingKey.toString("base64"),
    NEXT_PUBLIC_SUPABASE_URL: "https://fixture.example.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service",
  }))
    vi.stubEnv(name, value);
  db.create.mockReturnValue({ rpc: db.rpc });
  db.rpc.mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllEnvs());

it("records a signed hard bounce without retaining recipients or diagnostic text", async () => {
  expect((await POST(signed())).status).toBe(200);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith("record_resend_delivery", {
    p_mode: "test",
    p_message: message,
    p_callback: "msg_test_webhook",
    p_outcome: "hard_bounce",
    p_at: "2026-11-30T00:00:00.000Z",
  });
});
it("rejects a tampered or stale signature before accessing the database", async () => {
  expect((await POST(signed(payload, " "))).status).toBe(400);
  expect((await POST(signed(payload, "", 1000))).status).toBe(400);
  expect(db.create).not.toHaveBeenCalled();
});
it("records a temporary bounce without making it a permanent suppression signal", async () => {
  expect(
    (await POST(signed(payload.replace("Permanent", "Temporary")))).status,
  ).toBe(200);
  expect(db.rpc).toHaveBeenCalledWith(
    "record_resend_delivery",
    expect.objectContaining({
      p_outcome: "bounced",
    }),
  );
});
it("acknowledges unrelated signed events and retries valid outcomes after storage failure", async () => {
  expect(
    (await POST(signed(JSON.stringify({ type: "email.opened" })))).status,
  ).toBe(200);
  expect(db.rpc).not.toHaveBeenCalled();
  db.rpc.mockResolvedValueOnce({ error: { code: "08006" } });
  expect((await POST(signed())).status).toBe(503);
});
