"use server";

import { z } from "zod";
import { currentMarket, session } from "@/lib/data";
import { revalidatePath } from "@/lib/revalidation";
import { memberIdentifier } from "@/lib/riway-reconciliation";

type Result = { message: string; ok?: boolean };

export async function requestRiwayVerification(
  _: Result,
  form: FormData,
): Promise<Result> {
  const memberId = memberIdentifier.safeParse(form.get("memberId"));
  if (!memberId.success || form.get("agreed") !== "on")
    return {
      message: "Enter your existing RIWAY member ID and confirm the request.",
    };
  const { client, user } = await session();
  if (!user) return { message: "Sign in to request membership verification." };
  const result = await client.rpc("submit_riway_member_claim", {
    p_market: await currentMarket(),
    p_member: memberId.data,
  });
  if (result.error)
    return {
      message:
        result.error.code === "57014"
          ? "You have reached the daily request limit."
          : "A new verification request could not be opened. Check the current market and any existing request.",
    };
  revalidatePath("/account/membership/verify");
  revalidatePath("/admin/memberships/verify");
  return { message: "Verification requested.", ok: true };
}

export async function withdrawRiwayVerification(
  _: Result,
  form: FormData,
): Promise<Result> {
  const id = z.uuid().safeParse(form.get("claimId"));
  if (!id.success || form.get("agreed") !== "on")
    return { message: "Confirm the withdrawal." };
  const { client, user } = await session();
  if (!user) return { message: "Sign in to manage your request." };
  const result = await client.rpc("withdraw_riway_member_claim", {
    p_claim: id.data,
  });
  if (result.error || result.data !== true)
    return { message: "The pending request could not be withdrawn." };
  revalidatePath("/account/membership/verify");
  revalidatePath("/admin/memberships/verify");
  return { message: "Verification request withdrawn.", ok: true };
}
