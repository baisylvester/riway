import { currentMarket } from "@/lib/data";
import { db } from "@/lib/supabase/server";
import { enabledLocales, isLocale, localizedHref } from "@/lib/locales";
import { magazineCode, magazineLocation } from "@/lib/magazine-links";
import { allowsMagazineAttribution } from "@/lib/consent";
import { createClient } from "@supabase/supabase-js";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const code = magazineCode.safeParse((await params).code);
  const market = await currentMarket();
  const requestedLocale = new URL(request.url).searchParams.get("lang");
  const locale =
    isLocale(requestedLocale) &&
    enabledLocales(market).includes(requestedLocale)
      ? requestedLocale
      : "en";
  let target: unknown = null;
  if (code.success) {
    const args = {
      p_market: market,
      p_code: code.data,
    };
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    let resolved = false;
    if (
      url &&
      key &&
      process.env.NEXT_PUBLIC_MAGAZINE_ANALYTICS === "true" &&
      allowsMagazineAttribution(request.headers)
    ) {
      try {
        const result = await createClient(url, key, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
          .rpc("resolve_and_count_magazine_link", args)
          .abortSignal(AbortSignal.timeout(1500));
        if (!result.error) {
          resolved = true;
          target = result.data;
        }
      } catch {
        // Optional measurement cannot interrupt navigation.
      }
    }
    if (!resolved) {
      const client = await db();
      const result = await client.rpc("resolve_magazine_link", args);
      if (!result.error) target = result.data;
    }
  }
  return new Response(null, {
    status: 307,
    headers: {
      Location: localizedHref(magazineLocation(code.data, target), locale),
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
