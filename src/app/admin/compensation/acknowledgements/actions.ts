"use server";

import { z } from "zod";
import { session, staffAccess } from "@/lib/data";
import { revalidatePath } from "@/lib/revalidation";
import {
  riwayEvidenceReference,
  volumeCurrency,
  volumeExternalReference,
} from "@/lib/riway-reconciliation";

type Result = { message: string; ok?: boolean };

export async function reconcileRiwayVolume(
  _: Result,
  form: FormData,
): Promise<Result> {
  const v = z
    .object({
      event: z.uuid(),
      external: volumeExternalReference,
      amount: z
        .string()
        .regex(/^[1-9][0-9]{0,15}$/)
        .transform(Number)
        .pipe(z.number().int().max(Number.MAX_SAFE_INTEGER)),
      currency: volumeCurrency,
      reference: riwayEvidenceReference,
    })
    .safeParse(Object.fromEntries(form));
  if (!v.success || form.get("confirmed") !== "on")
    return {
      message:
        "Enter the accepted RIWAY event facts and acknowledgement reference.",
    };
  const access = await staffAccess();
  if (!access.allowed || !access.mfa)
    return { message: "Staff verification required." };
  const { client } = await session();
  const d = v.data;
  const result = await client.rpc("reconcile_riway_volume_ack", {
    p_event: d.event,
    p_external: d.external,
    p_amount: d.amount,
    p_currency: d.currency,
    p_reference: d.reference,
  });
  if (result.error || result.data !== true)
    return {
      message:
        "The acknowledgement could not be recorded. Check the event facts, market role, and whether a delivery or reconciliation is in progress.",
    };
  revalidatePath("/admin/compensation");
  revalidatePath("/admin/compensation/acknowledgements");
  return { message: "RIWAY acknowledgement recorded.", ok: true };
}
