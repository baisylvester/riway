import { NextResponse } from "next/server";
import { marketSchema } from "@/lib/domain";
import { failure, sameOrigin } from "@/lib/http";
import { enabledLocales } from "@/lib/locales";
import { marketCookieName, marketCookieOptions } from "@/lib/market-cookie";
export async function POST(request: Request) {
  if (!sameOrigin(request)) return failure("Invalid request origin", 403);
  const parsed = marketSchema.safeParse(
    (await request.json().catch(() => null))?.market,
  );
  if (!parsed.success) return failure("Invalid market");
  const r = NextResponse.json({
    market: parsed.data,
    locales: enabledLocales(parsed.data),
  });
  r.cookies.set(marketCookieName, parsed.data, marketCookieOptions());
  return r;
}
