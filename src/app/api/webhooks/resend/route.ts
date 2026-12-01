import { createClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { z } from "zod";
import { limitedText } from "@/lib/request-body";

const outcomes = {
  "email.delivery_delayed": "delayed",
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.suppressed": "suppressed",
  "email.failed": "failed",
} as const;

const deliveryEvent = z.object({
  type: z.enum([
    "email.delivery_delayed",
    "email.delivered",
    "email.bounced",
    "email.complained",
    "email.suppressed",
    "email.failed",
  ]),
  created_at: z.iso.datetime({ offset: true }),
  data: z.object({
    email_id: z.uuid(),
    bounce: z.object({ type: z.string() }).optional(),
  }),
});

export async function POST(request: Request) {
  const mode = process.env.EMAIL_DELIVERY_MODE || "test";
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const key = process.env.RESEND_API_KEY;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const databaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    process.env.EMAIL_PROVIDER !== "resend" ||
    !secret ||
    !key ||
    !url ||
    !databaseKey ||
    !["test", "live"].includes(mode) ||
    (mode === "live" && process.env.NODE_ENV !== "production")
  )
    return new Response(null, { status: 503 });

  const id = request.headers.get("svix-id") ?? "";
  const timestamp = request.headers.get("svix-timestamp") ?? "";
  const signature = request.headers.get("svix-signature") ?? "";
  if (
    !/^[A-Za-z0-9_-]{1,160}$/.test(id) ||
    !/^\d{1,12}$/.test(timestamp) ||
    !signature ||
    signature.length > 2048
  )
    return new Response(null, { status: 400 });
  let verified;
  try {
    verified = new Resend(key).webhooks.verify({
      payload: await limitedText(request, 32768),
      headers: { id, timestamp, signature },
      webhookSecret: secret,
    });
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!Object.hasOwn(outcomes, verified?.type))
    return Response.json({ received: true });
  const parsed = deliveryEvent.safeParse(verified);
  if (!parsed.success) return new Response(null, { status: 400 });
  const event = parsed.data;
  const outcome =
    event.type === "email.bounced" && event.data.bounce?.type === "Permanent"
      ? "hard_bounce"
      : outcomes[event.type];
  const db = createClient(url, databaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const result = await db.rpc("record_resend_delivery", {
      p_mode: mode,
      p_message: event.data.email_id,
      p_callback: id,
      p_outcome: outcome,
      p_at: event.created_at,
    });
    if (result.error) return new Response(null, { status: 503 });
  } catch {
    return new Response(null, { status: 503 });
  }
  return Response.json({ received: true });
}
