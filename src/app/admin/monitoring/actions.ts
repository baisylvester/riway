"use server";

import { z } from "zod";
import { observationScope } from "../../../../deployment/worker-observation";
import { session, staffAccess } from "@/lib/data";
import { marketSchema } from "@/lib/domain";
import { workerKeySchema } from "@/lib/integration-health";
import { revalidatePath } from "@/lib/revalidation";

type Result = { message: string; ok?: boolean };

export async function saveWorkerAlert(
  _: Result,
  form: FormData,
): Promise<Result> {
  const fields = Object.fromEntries(form);
  const input = z
    .object({
      market: marketSchema,
      worker: workerKeySchema,
      action: z.enum(["subscribe", "withdraw"]),
    })
    .safeParse(fields);
  const subscription = z
    .object({
      threshold: z.coerce.number().int().min(2).max(60),
      reference: z.string().trim().min(5).max(120),
    })
    .safeParse(fields);
  if (
    !input.success ||
    form.get("approved") !== "on" ||
    (input.data.action === "subscribe" && !subscription.success)
  )
    return { message: "Confirm the worker and the reviewed alert threshold." };
  const deployment = observationScope();
  if (!deployment)
    return { message: "Monitoring is disabled for this deployment." };
  const { allowed, mfa } = await staffAccess();
  if (!allowed || !mfa) return { message: "Staff verification required." };
  const { client } = await session();
  const result = await client.rpc("save_worker_alert_subscription", {
    p_market: input.data.market,
    p_worker: input.data.worker,
    p_deployment: deployment,
    p_threshold: subscription.data?.threshold ?? null,
    p_reference: subscription.data?.reference ?? null,
    p_enabled: input.data.action === "subscribe",
  });
  if (result.error)
    return { message: "Check your market role and choose an observed worker." };
  revalidatePath("/admin/monitoring");
  return {
    ok: true,
    message:
      input.data.action === "subscribe"
        ? "Worker alert subscription saved."
        : "Worker alert subscription withdrawn.",
  };
}
