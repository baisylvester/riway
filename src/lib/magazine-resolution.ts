import "server-only";
import type { Market } from "./domain";
import { magazineDestination } from "./magazine-links";
import { db } from "./supabase/server";

export async function approvedMagazineDestination(
  market: Market,
  code: string,
) {
  try {
    const client = await db();
    const result = await client
      .rpc("resolve_magazine_link", { p_market: market, p_code: code })
      .abortSignal(AbortSignal.timeout(1500));
    if (result.error) return null;
    const target = magazineDestination.safeParse(result.data);
    return target.success ? target.data : null;
  } catch {
    return null;
  }
}
