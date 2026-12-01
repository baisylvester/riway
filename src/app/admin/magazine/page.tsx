import { z } from "zod";
import Link from "@/components/localized-link";
import { StaffActionForm } from "@/components/staff-action-form";
import { currentMarket, session } from "@/lib/data";
import { magazineHref, staffMagazineLink } from "@/lib/magazine-links";
import { approveMagazineLink, withdrawMagazineLink } from "./actions";

export const metadata = { title: "Magazine links" };

export default async function MagazineLinks({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const current = await searchParams;
  const { client } = await session();
  const market = await currentMarket();
  const requested = z.coerce
    .number()
    .int()
    .min(0)
    .max(10000)
    .safeParse(current.page);
  const page = requested.success ? requested.data : 0;
  const result = await client.rpc("staff_magazine_links", {
    p_market: market,
    p_page: page,
  });
  const entries = z.array(staffMagazineLink).safeParse(result.data);
  return (
    <section className="stack">
      <h1>Magazine links</h1>
      <p>
        Current market {market}. A withdrawn or unavailable destination opens
        the market’s shop.
      </p>
      {!entries.success ? (
        <p>Market administrator or compliance access is required.</p>
      ) : (
        <>
          <div className="panel">
            <StaffActionForm
              action={approveMagazineLink}
              submit="Approve Magazine link"
            >
              <label>
                Link code{" "}
                <input
                  name="code"
                  pattern="[a-z0-9][a-z0-9\-]{1,62}[a-z0-9]"
                  minLength={3}
                  maxLength={64}
                  required
                />
              </label>
              <label>
                Destination{" "}
                <select name="destination">
                  <option value="shop">Shop</option>
                  <option value="product">Product page</option>
                </select>
              </label>
              <label>
                Product slug for a product page{" "}
                <input name="slug" maxLength={120} />
              </label>
              <label>
                Approval reference{" "}
                <input
                  name="reference"
                  minLength={5}
                  maxLength={120}
                  required
                />
              </label>
              <label className="check">
                <input name="approved" type="checkbox" required /> I verified
                this link with the Magazine owner.
              </label>
            </StaffActionForm>
          </div>
          {entries.data.map((link) => (
            <article className="panel stack" key={link.id}>
              <p>
                <strong>{link.code}</strong> ·{" "}
                {link.withdrawn
                  ? "Withdrawn"
                  : link.productSlug || "Market shop"}
              </p>
              <p>Approval reference {link.approvalReference}</p>
              {link.redirects30Days !== undefined && (
                <p>
                  Opted-in redirects in the past 30 days {link.redirects30Days}
                </p>
              )}
              {!link.withdrawn && (
                <>
                  <a href={magazineHref(link.code, market)}>
                    Open Magazine link
                  </a>
                  <StaffActionForm
                    action={withdrawMagazineLink}
                    submit="Withdraw Magazine link"
                  >
                    <input name="id" type="hidden" value={link.id} />
                    <label className="check">
                      <input name="confirmed" type="checkbox" required /> I
                      confirm withdrawal of this link.
                    </label>
                  </StaffActionForm>
                </>
              )}
            </article>
          ))}
          <nav aria-label="Magazine link pages">
            {page > 0 && <Link href={`?page=${page - 1}`}>Previous links</Link>}
            {entries.data.length === 25 && (
              <Link href={`?page=${page + 1}`}>Next links</Link>
            )}
          </nav>
        </>
      )}
    </section>
  );
}
