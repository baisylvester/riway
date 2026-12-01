import { session } from "@/lib/data";
import { sameOrigin, failure } from "@/lib/http";
import { limitedBytes } from "@/lib/request-body";
import {
  assistantAudioFormats,
  isAssistantAudioType,
  isAssistantRateError,
} from "@/lib/product-assistant";
import {
  assistantConfiguration,
  transcribeAssistantAudio,
} from "@/services/approved-content-assistant";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return failure("Invalid request origin.", 403);
  const { client, user } = await session();
  if (!user) return failure("Sign in required.", 401);
  if (!assistantConfiguration().voice)
    return failure("Voice assistance is unavailable.", 503);
  if (request.headers.get("x-riway-voice-consent") !== "yes")
    return failure("Voice processing consent is required.", 400);
  const type =
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ??
    "";
  if (!isAssistantAudioType(type))
    return failure("WebM or MP4 audio required.", 415);
  let bytes;
  try {
    bytes = await limitedBytes(request, 2_000_000);
  } catch {
    return failure("The recording could not be read or is too large.", 413);
  }
  const webm = [0x1a, 0x45, 0xdf, 0xa3].every(
    (byte, index) => bytes[index] === byte,
  );
  const mp4 =
    bytes.length >= 16 &&
    [0x66, 0x74, 0x79, 0x70].every((byte, index) => bytes[index + 4] === byte);
  if (type === "audio/webm" ? !webm : !mp4)
    return failure("Invalid audio recording.");
  const rate = await client
    .rpc("assistant_voice_rate")
    .abortSignal(request.signal);
  if (rate.error) {
    return isAssistantRateError(rate.error)
      ? failure("Voice request limit reached. Please try later.", 429)
      : failure(
          "Voice assistance is unavailable. Please type your question.",
          503,
        );
  }
  try {
    return Response.json(
      {
        text: await transcribeAssistantAudio(
          new File([bytes], `question.${assistantAudioFormats[type]}`, {
            type,
          }),
          fetch,
          request.signal,
        ),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return failure(
      "The recording could not be transcribed. Please type your question.",
      503,
    );
  }
}
