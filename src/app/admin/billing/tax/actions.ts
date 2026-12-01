"use server";

import { z } from "zod";
import { session, staffAccess } from "@/lib/data";
import { marketSchema } from "@/lib/domain";
import { revalidatePath } from "@/lib/revalidation";
import { parseTestTaxRates, testTaxVersion } from "@/lib/test-checkout-tax";

type Result = { message: string; ok?: boolean };
const fields = z.object({
  market: marketSchema,
  prior: z.union([z.uuid(), z.literal("")]),
});

export async function saveTestCheckoutTax(
  _: Result,
  form: FormData,
): Promise<Result> {
  const access = await staffAccess();
  if (!access.allowed || !access.mfa)
    return { message: "Market billing access with MFA is required." };
  const parsed = fields.safeParse(Object.fromEntries(form));
  if (!parsed.success || form.get("confirmed") !== "on")
    return { message: "Confirm the sandbox policy change." };
  const { client } = await session();
  const { market, prior } = parsed.data;
  if (form.get("operation") === "withdraw") {
    if (!prior) return { message: "Choose the current sandbox policy." };
    const result = await client.rpc("withdraw_test_checkout_tax", {
      p_market: market,
      p_policy: prior,
    });
    if (result.error || result.data !== true)
      return {
        message:
          "The current sandbox policy could not be withdrawn. Refresh and check your market access.",
      };
    revalidatePath("/admin/billing/tax");
    return { ok: true, message: "Sandbox tax policy withdrawn." };
  }
  const version = testTaxVersion.safeParse(form.get("version"));
  const reference = z
    .string()
    .trim()
    .min(5)
    .max(120)
    .safeParse(form.get("reference"));
  const rates = parseTestTaxRates(form.get("rates"));
  if (!version.success || !reference.success || !rates)
    return {
      message:
        "Enter a version, approval reference, and one product UUID and rate per line.",
    };
  const result = await client.rpc("publish_test_checkout_tax", {
    p_market: market,
    p_version: version.data,
    p_rates: rates,
    p_reference: reference.data,
    p_prior: prior || null,
  });
  if (result.error || !z.uuid().safeParse(result.data).success)
    return {
      message:
        result.error?.code === "40001"
          ? "The sandbox policy changed. Refresh before publishing."
          : "Policy unavailable. Check market access, product IDs, rates, and the new version.",
    };
  revalidatePath("/admin/billing/tax");
  return { ok: true, message: "Sandbox tax policy published." };
}
