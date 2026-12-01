import { redirect } from "next/navigation";
import { currentMarket } from "@/lib/data";
import { marketSchema, markets } from "@/lib/domain";
import {
  magazineCode,
  magazineHref,
  magazineLocale,
} from "@/lib/magazine-links";
import { approvedMagazineDestination } from "@/lib/magazine-resolution";

export const metadata = { title: "Choose your shop", robots: { index: false } };

export default async function MagazineMarketChoice({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ market?: string; lang?: string }>;
}) {
  const [{ code: rawCode }, query, current] = await Promise.all([
    params,
    searchParams,
    currentMarket(),
  ]);
  const code = magazineCode.safeParse(rawCode);
  const selected = marketSchema.safeParse(query.market);
  if (
    !code.success ||
    !selected.success ||
    !(await approvedMagazineDestination(selected.data, code.data))
  )
    redirect("/shop");
  const href = magazineHref(
    code.data,
    selected.data,
    magazineLocale(query.lang, selected.data),
  );
  if (selected.data === current) redirect(href);
  return (
    <section className="section page-section stack">
      <h1>Open the {markets[selected.data].name} shop?</h1>
      <p>
        This Magazine link opens the {markets[selected.data].name} shop. Your
        current shop is {markets[current].name}.
      </p>
      <form action={href} method="post">
        <button className="button" type="submit">
          Continue to {markets[selected.data].name}
        </button>
      </form>
      <a href="/shop">Stay in the {markets[current].name} shop</a>
    </section>
  );
}
