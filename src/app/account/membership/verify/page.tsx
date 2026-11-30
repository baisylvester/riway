import Link from "next/link";
import { currentMarket, requireSession } from "@/lib/data";
import { markets } from "@/lib/domain";
import { myRiwayClaim } from "@/lib/riway-reconciliation";
import { StaffActionForm } from "@/components/staff-action-form";
import { requestRiwayVerification, withdrawRiwayVerification } from "./actions";

export const metadata = { title: "Verify existing RIWAY membership" };

export default async function RiwayMemberVerification() {
  const [{ client }, market] = await Promise.all([
    requireSession(),
    currentMarket(),
  ]);
  const result = await client.rpc("my_riway_member_claim", {
    p_market: market,
  });
  const summary = myRiwayClaim.safeParse(result.data);
  const claim = summary.data?.claim;
  return (
    <section className="panel stack">
      <h1>Verify your existing RIWAY membership</h1>
      <Link href="/account/membership">Your membership</Link>
      {claim && (
        <>
          <dl>
            <dt>RIWAY member ID</dt>
            <dd>{claim.memberId}</dd>
            <dt>Market</dt>
            <dd>{markets[claim.market].name}</dd>
            <dt>Verification status</dt>
            <dd>
              {claim.status === "verified"
                ? "Existing RIWAY identity verified"
                : claim.status}
            </dd>
            {claim.verifiedSponsorId && (
              <>
                <dt>Verified RIWAY sponsor ID</dt>
                <dd>{claim.verifiedSponsorId}</dd>
              </>
            )}
          </dl>
          {claim.status === "pending" && claim.challenge && (
            <>
              <p>
                Give this code to the RIWAY reviewer through the identity
                verification process approved for your market.
              </p>
              <p>
                <strong>Verification code</strong>{" "}
                <code style={{ overflowWrap: "anywhere" }}>
                  {claim.challenge}
                </code>
              </p>
              <p>
                Expires{" "}
                <time dateTime={claim.validUntil}>
                  {new Date(claim.validUntil)
                    .toISOString()
                    .slice(0, 16)
                    .replace("T", " ")}{" "}
                  UTC
                </time>
                .
              </p>
              <StaffActionForm
                action={withdrawRiwayVerification}
                submit="Withdraw request"
              >
                <input name="claimId" type="hidden" value={claim.id} />
                <label className="check">
                  <input name="agreed" type="checkbox" required /> I confirm
                  withdrawal.
                </label>
              </StaffActionForm>
            </>
          )}
        </>
      )}
      {(!claim || claim.status === "expired" || claim.status === "withdrawn") &&
        (summary.data?.available ? (
          <StaffActionForm
            action={requestRiwayVerification}
            submit="Request verification"
          >
            <p>Current market {markets[market].name}.</p>
            <label>
              RIWAY member ID{" "}
              <input
                name="memberId"
                maxLength={128}
                minLength={2}
                required
                autoComplete="off"
              />
            </label>
            <label className="check">
              <input name="agreed" type="checkbox" required /> I am requesting
              verification of my own existing membership.
            </label>
          </StaffActionForm>
        ) : (
          <p>Existing-member verification is unavailable in this market.</p>
        ))}
      <p>Member pricing and eligibility follow RIWAY’s approved process.</p>
    </section>
  );
}
