"use server";

import { z } from "zod";
import { session, staffAccess } from "@/lib/data";
import {
  memberIdentifier,
  riwayEvidenceReference,
  verificationCode,
} from "@/lib/riway-reconciliation";
import { revalidatePath } from "@/lib/revalidation";

type Result = { message: string; ok?: boolean };

export async function verifyExistingRiwayMember(
  _: Result,
  form: FormData,
): Promise<Result> {
  const v = z
    .object({
      claim: z.uuid(),
      code: verificationCode,
      member: memberIdentifier,
      sponsor: z
        .string()
        .trim()
        .max(128)
        .regex(/^[^\u0000-\u001f\u007f]*$/),
      reference: riwayEvidenceReference,
    })
    .safeParse(Object.fromEntries(form));
  if (!v.success || form.get("verified") !== "on")
    return { message: "Confirm the facts verified through RIWAY." };
  const { allowed, mfa } = await staffAccess();
  if (!allowed || !mfa) return { message: "Staff verification required." };
  const { client } = await session();
  const d = v.data;
  const result = await client.rpc("verify_riway_member_claim", {
    p_claim: d.claim,
    p_challenge: d.code,
    p_member: d.member,
    p_sponsor: d.sponsor || null,
    p_reference: d.reference,
  });
  if (result.error?.code === "23514")
    return {
      message:
        "RIWAY placement differs from the website introduction. Refer the case to RIWAY for reconciliation.",
    };
  if (result.error || result.data !== true)
    return {
      message:
        "Verification could not be recorded. Check the approved market, current code, and existing member binding.",
    };
  revalidatePath("/admin/memberships/verify");
  revalidatePath("/account/membership/verify");
  return { message: "Existing RIWAY identity verified.", ok: true };
}
