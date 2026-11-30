export class StripeMethodError extends Error {}

export function payNowAmountEligible(totalMinor: number) {
  return (
    Number.isSafeInteger(totalMinor) &&
    totalMinor >= 50 &&
    totalMinor <= 20_000_000
  );
}
