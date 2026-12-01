import { z } from "zod";

const minor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const rate = z.number().int().min(0).max(10_000);
export const testTaxVersion = z.string().regex(/^[A-Za-z0-9._-]{3,80}$/);
export const testTaxSnapshot = z
  .object({
    policyId: z.uuid(),
    version: testTaxVersion,
    mode: z.literal("test"),
    currency: z.enum(["PHP", "SGD", "MYR"]),
    taxMinor: minor,
    lines: z
      .array(
        z.object({
          productId: z.uuid(),
          rateBps: rate,
          taxableGrossMinor: minor,
          taxMinor: minor,
        }),
      )
      .min(1)
      .max(30),
  })
  .refine(
    ({ lines, taxMinor }) =>
      new Set(lines.map((line) => line.productId)).size === lines.length &&
      lines.reduce((sum, line) => sum + BigInt(line.taxMinor), 0n) ===
        BigInt(taxMinor) &&
      lines.every((line) => {
        const basis = BigInt(line.rateBps);
        const divisor = 10_000n + basis;
        return (
          BigInt(line.taxMinor) ===
          (2n * BigInt(line.taxableGrossMinor) * basis + divisor) /
            (2n * divisor)
        );
      }),
  );
export const staffTestTax = z.object({
  enabled: z.boolean(),
  current: z
    .object({
      id: z.uuid(),
      version: testTaxVersion,
      rates: z.record(z.uuid(), rate),
      reference: z.string().min(5).max(120),
    })
    .nullable(),
});
export function parseTestTaxRates(input: FormDataEntryValue | null) {
  if (typeof input !== "string" || input.length > 25_000) return null;
  const parsed: Record<string, number> = {};
  for (const line of input.trim().split(/\r?\n/)) {
    const match = /^([a-f0-9-]{36})\s*,\s*(\d{1,5})$/i.exec(line.trim());
    if (!match) return null;
    const product = match[1].toLowerCase();
    const value = Number(match[2]);
    if (
      Object.hasOwn(parsed, product) ||
      !z.uuid().safeParse(product).success ||
      !rate.safeParse(value).success
    )
      return null;
    parsed[product] = value;
  }
  return parsed;
}
