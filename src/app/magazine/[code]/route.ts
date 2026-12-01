import { currentMarket } from "@/lib/data";
import { localizedHref } from "@/lib/locales";
import {
  magazineCode,
  magazineHref,
  magazineLocale,
  magazineLocation,
} from "@/lib/magazine-links";
import { approvedMagazineDestination } from "@/lib/magazine-resolution";
import { allowsMagazineAttribution } from "@/lib/consent";
import { marketSchema } from "@/lib/domain";
import { sameOrigin } from "@/lib/http";
import { marketCookieName, marketCookieOptions } from "@/lib/market-cookie";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

type Context = { params: Promise<{ code: string }> };

function redirectTo(location: string, status = 307) {
  return new NextResponse(null, {
    status,
    headers: {
      Location: location,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

export async function GET(request: Request, { params }: Context) {
  const code = magazineCode.safeParse((await params).code);
  const market = await currentMarket();
  const query = new URL(request.url).searchParams;
  const locale = magazineLocale(query.get("lang"), market);
  if (query.has("market")) {
    const selected = marketSchema.safeParse(query.get("market"));
    if (!code.success || !selected.success)
      return redirectTo(localizedHref("/shop", locale));
    if (selected.data !== market) {
      if (!(await approvedMagazineDestination(selected.data, code.data)))
        return redirectTo(localizedHref("/shop", locale));
      const nextLocale = magazineLocale(query.get("lang"), selected.data);
      const choice = magazineHref(code.data, selected.data, nextLocale).replace(
        "/magazine/",
        "/magazine/choose/",
      );
      return redirectTo(choice);
    }
  }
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
    if (!resolved)
      target = await approvedMagazineDestination(market, code.data);
  }
  return redirectTo(localizedHref(magazineLocation(code.data, target), locale));
}

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const query = new URL(request.url).searchParams;
  const target = marketSchema.safeParse(query.get("market"));
  const code = magazineCode.safeParse((await params).code);
  if (
    !target.success ||
    !code.success ||
    !(await approvedMagazineDestination(target.data, code.data))
  )
    return redirectTo("/shop", 303);

  const url = magazineHref(
    code.data,
    target.data,
    magazineLocale(query.get("lang"), target.data),
  );
  const response = redirectTo(url, 303);
  response.cookies.set(marketCookieName, target.data, marketCookieOptions());
  return response;
}
