import Link from "next/link";
import { currentMarket, session } from "@/lib/data";
import { markets } from "@/lib/domain";
import { pageNumber } from "@/lib/pagination";
import { staffRiwayClaims } from "@/lib/riway-reconciliation";
import { StaffActionForm } from "@/components/staff-action-form";
import { verifyExistingRiwayMember } from "./actions";

export const metadata = { title: "Existing RIWAY member review" };

export default async function RiwayStaffMemberReview({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const [{ client }, market, query] = await Promise.all([
    session(),
    currentMarket(),
    searchParams,
  ]);
  const page = pageNumber(query.page);
  const result = await client.rpc("staff_riway_member_claims", {
    p_market: market,
    p_page: page,
  });
  const claims = staffRiwayClaims.safeParse(result.data);
  return (
    <section className="stack">
      <h1>Existing RIWAY member review</h1>
      <Link href="/admin/memberships">Membership administration</Link>
      <p>
        Current market {markets[market].name}. Verify identity and placement
        through the RIWAY process approved for this market.
      </p>
      {!claims.success ? (
        <p>Market administrator or compliance access with MFA is required.</p>
      ) : !claims.data.length ? (
        <p>No pending claims on this page.</p>
      ) : (
        claims.data.map((claim) => (
          <article key={claim.id} className="panel stack">
            <h2>Claim {claim.id.slice(0, 8).toUpperCase()}</h2>
            <p>Claimed RIWAY member ID {claim.memberId}</p>
            <StaffActionForm
              action={verifyExistingRiwayMember}
              submit="Record verified RIWAY identity"
            >
              <input name="claim" type="hidden" value={claim.id} />
              <label>
                Code received through the approved identity check{" "}
                <input
                  name="code"
                  minLength={32}
                  maxLength={32}
                  required
                  autoComplete="off"
                />
              </label>
              <label>
                RIWAY member ID from the member record{" "}
                <input name="member" minLength={2} maxLength={128} required />
              </label>
              <label>
                Authoritative sponsor ID, if assigned{" "}
                <input name="sponsor" maxLength={128} />
              </label>
              <label>
                RIWAY verification reference{" "}
                <input
                  name="reference"
                  minLength={5}
                  maxLength={200}
                  required
                />
              </label>
              <label className="check">
                <input type="checkbox" name="verified" required /> I verified
                that the requester controls the RIWAY member record and checked
                its placement.
              </label>
            </StaffActionForm>
          </article>
        ))
      )}
      <nav aria-label="Member review pages">
        {page > 1 && <Link href={`?page=${page - 1}`}>Previous claims</Link>}
        {claims.data?.length === 25 && page < 1000 && (
          <Link href={`?page=${page + 1}`}>Next claims</Link>
        )}
      </nav>
    </section>
  );
}
