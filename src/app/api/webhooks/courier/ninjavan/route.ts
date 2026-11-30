import { failure } from "@/lib/http";
import { limitedBytes } from "@/lib/request-body";
import {
  ninjaVanTestWebhookAvailable,
  saveNinjaVanTestEvent,
  verifyNinjaVanTestEvent,
} from "@/services/ninjavan-test";

export async function POST(request: Request) {
  if (!ninjaVanTestWebhookAvailable())
    return failure("Courier sandbox webhook is unavailable.", 503);
  let event;
  try {
    event = verifyNinjaVanTestEvent(
      await limitedBytes(request, 64 * 1024),
      request.headers.get("X-Ninjavan-Hmac-Sha256") ?? "",
      process.env.NINJAVAN_TEST_CLIENT_SECRET!,
    );
  } catch {
    return failure("Invalid courier sandbox webhook.", 400);
  }
  try {
    if (event) await saveNinjaVanTestEvent(event);
    return Response.json(
      { received: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return failure("Courier sandbox event could not be stored.", 503);
  }
}
