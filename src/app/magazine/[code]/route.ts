import { currentMarket } from "@/lib/data";
import { db } from "@/lib/supabase/server";
import { enabledLocales, isLocale, localizedHref } from "@/lib/locales";
import { magazineCode, magazineLocation } from "@/lib/magazine-links";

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
    const client = await db();
    const result = await client.rpc("resolve_magazine_link", {
      p_market: market,
      p_code: code.data,
    });
    if (!result.error) target = result.data;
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
