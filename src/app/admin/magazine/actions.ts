"use server";

import { z } from "zod";
import { currentMarket, session, staffAccess } from "@/lib/data";
import { magazineCode, magazineProductSlug } from "@/lib/magazine-links";
import { revalidatePath } from "@/lib/revalidation";

type Result = { message: string; ok?: boolean };

export async function approveMagazineLink(
  _: Result,
  form: FormData,
): Promise<Result> {
  const v = z
    .object({
      code: magazineCode,
      destination: z.enum(["shop", "product"]),
      reference: z.string().trim().min(5).max(120),
    })
    .safeParse(Object.fromEntries(form));
  const slug = magazineProductSlug.safeParse(
    String(form.get("slug") || "").trim(),
  );
  if (
    !v.success ||
    (v.data.destination === "product" && !slug.success) ||
    form.get("approved") !== "on"
  )
    return {
      message:
        "Enter the reviewed Magazine code, destination and approval reference.",
    };
  const { allowed, mfa } = await staffAccess();
  if (!allowed || !mfa) return { message: "Staff verification required." };
  const { client } = await session();
  const { error } = await client.rpc("save_magazine_link", {
    p_market: await currentMarket(),
    p_code: v.data.code,
    p_destination: v.data.destination,
    p_slug: v.data.destination === "product" ? slug.data : null,
    p_reference: v.data.reference,
  });
  if (error?.code === "23505")
    return { message: "This link code has already been used in this market." };
  if (error)
    return {
      message:
        "Choose a published product approved for this market, or choose the shop.",
    };
  revalidatePath("/admin/magazine");
  return { message: "Magazine link approved.", ok: true };
}

export async function withdrawMagazineLink(
  _: Result,
  form: FormData,
): Promise<Result> {
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success || form.get("confirmed") !== "on")
    return { message: "Confirm the link withdrawal." };
  const { allowed, mfa } = await staffAccess();
  if (!allowed || !mfa) return { message: "Staff verification required." };
  const { client } = await session();
  const { error } = await client.rpc("withdraw_magazine_link", {
    p_id: id.data,
    p_market: await currentMarket(),
  });
  if (error)
    return { message: "Could not withdraw this market’s Magazine link." };
  revalidatePath("/admin/magazine");
  return { message: "Magazine link withdrawn.", ok: true };
}
