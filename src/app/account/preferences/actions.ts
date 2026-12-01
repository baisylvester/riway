"use server";
import { z } from "zod";
import { revalidatePath } from "@/lib/revalidation";
import { session } from "@/lib/data";
type Result = { message: string; ok?: boolean };
export async function saveSampleSmsPreference(
  _: Result,
  f: FormData,
): Promise<Result> {
  if (process.env.RIWAY_MANUAL_SANDBOX !== "1")
    return { message: "Sample SMS is disabled." };
  const revision = z.coerce
    .number()
    .int()
    .nonnegative()
    .safeParse(f.get("revision"));
  if (!revision.success || f.get("version") !== "reorder-sms-sandbox-v1")
    return { message: "Reload the current communication preferences." };
  const { client, user } = await session();
  if (!user) return { message: "Sign in required." };
  const { error } = await client.rpc("set_sample_sms_preference", {
    p_enabled: f.get("sms") === "on",
    p_revision: revision.data,
    p_version: "reorder-sms-sandbox-v1",
  });
  if (error)
    return {
      message:
        error.code === "40001"
          ? "Preferences changed. Reload before saving."
          : "Sample SMS preference could not be saved.",
    };
  revalidatePath("/account/preferences");
  return { ok: true, message: "Sample SMS preference saved." };
}

export async function queueSampleSmsReminder(
  _: Result,
  f: FormData,
): Promise<Result> {
  if (process.env.RIWAY_MANUAL_SANDBOX !== "1")
    return { message: "Sample SMS is disabled." };
  const revision = z.coerce
    .number()
    .int()
    .positive()
    .safeParse(f.get("revision"));
  if (!revision.success)
    return { message: "Reload your sample SMS preference." };
  const { client, user } = await session();
  if (!user) return { message: "Sign in required." };
  const { data, error } = await client.rpc("queue_sample_sms_reminder", {
    p_revision: revision.data,
  });
  if (error || data !== true)
    return {
      message:
        "The sample reminder was declined. Check your SMS preference and privacy restrictions.",
    };
  revalidatePath("/account/preferences");
  return { ok: true, message: "Sample reminder request recorded." };
}

export async function saveReorderPreference(
  _: Result,
  f: FormData,
): Promise<Result> {
  const { client, user } = await session();
  if (!user) return { message: "Sign in required." };
  const revision = z.coerce
    .number()
    .int()
    .nonnegative()
    .safeParse(f.get("revision"));
  if (!revision.success || f.get("version") !== "reorder-email-v1")
    return { message: "Reload the current communication preferences." };
  const { error } = await client.rpc("set_reorder_preference", {
    p_enabled: f.get("email") === "on",
    p_revision: revision.data,
    p_version: "reorder-email-v1",
  });
  if (error)
    return {
      message:
        error.code === "40001"
          ? "Preferences changed. Reload before saving."
          : "Preferences could not be saved.",
    };
  revalidatePath("/account/preferences");
  return { ok: true, message: "Reorder email preference saved." };
}
