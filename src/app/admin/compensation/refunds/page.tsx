import Link from "@/components/localized-link";
import { StaffActionForm } from "@/components/staff-action-form";
import {
  compensationRefundLabels,
  compensationRefundSchema,
} from "@/lib/compensation-refund-evidence";
import { currentMarket, session } from "@/lib/data";
import { marketSchema, markets, money } from "@/lib/domain";
import { pageNumber } from "@/lib/pagination";
import { recordRefundEvidence } from "./actions";

export const metadata = { title: "RIWAY refund reconciliation" };

export default async function CompensationRefunds({
  searchParams,
}: {
  searchParams: Promise<{ market?: string; page?: string }>;
}) {
  const { client, user } = await session();
  const query = await searchParams;
  const { data: roles } = await client
    .from("staff_roles")
    .select("market")
    .eq("user_id", user?.id ?? "")
    .in("role", ["admin", "operations", "compliance"]);
  const allowed = [
    ...new Set(
      (roles ?? []).flatMap(({ market }) => {
        const valid = marketSchema.safeParse(market);
        return valid.success ? [valid.data] : [];
      }),
    ),
  ].sort();
  const requested = marketSchema.safeParse(
    query.market ?? (await currentMarket()),
  );
  const market =
    requested.success && allowed.includes(requested.data)
      ? requested.data
      : allowed[0];
  const page = pageNumber(query.page);
  const response = market
    ? await client.rpc("staff_compensation_refunds", {
        p_market: market,
        p_page: page - 1,
      })
    : null;
  const parsed = compensationRefundSchema.safeParse(response?.data);
  return (
    <div className="stack">
      <h1>RIWAY refund reconciliation</h1>
      <p>
        Review settled order refunds and record the result you verified in
        RIWAY. Market staff can read the evidence. Administrators and compliance
        staff can record it.
      </p>
      <Link href="/admin/compensation">RIWAY volume sync</Link>
      {market ? (
        <form method="get" className="admin-actions">
          <label>
            Market{" "}
            <select name="market" defaultValue={market}>
              {allowed.map((code) => (
                <option key={code} value={code}>
                  {markets[code].name}
                </option>
              ))}
            </select>
          </label>
          <button className="button button-outline">
            View settled refunds
          </button>
        </form>
      ) : (
        <p className="notice">
          Market staff access with second-step verification is required.
        </p>
      )}
      {market && !parsed.success && (
        <p className="notice">Refund evidence could not be loaded.</p>
      )}
      {parsed.success && (
        <>
          {parsed.data.refunds.length === 0 && (
            <p>No settled sponsored refunds on this page.</p>
          )}
          {parsed.data.refunds.map((refund) => {
            const final = refund.status === "final_review";
            const amount = final ? refund.cumulativeMinor : refund.amountMinor;
            const recordable =
              parsed.data.canRecord && (refund.status === "pending" || final);
            return (
              <article className="panel stack" key={refund.id}>
                <h2>Refund {refund.id.slice(0, 8).toUpperCase()}</h2>
                <p>
                  {money(refund.amountMinor, refund.currency)} settled on{" "}
                  {refund.settledAt.slice(0, 10)} UTC
                  {!refund.livemode && " · Test payment"}
                </p>
                <p>{compensationRefundLabels[refund.status]}</p>
                <Link href={`/admin/returns?order=${refund.orderId}`}>
                  View order and refund
                </Link>
                {refund.acknowledgement && (
                  <p className="small">
                    RIWAY reference {refund.acknowledgement}
                  </p>
                )}
                {recordable && (
                  <StaffActionForm
                    action={recordRefundEvidence}
                    submit="Record verified RIWAY evidence"
                  >
                    <input name="refund" type="hidden" value={refund.id} />
                    {final ? (
                      <input
                        name="disposition"
                        type="hidden"
                        value="final_reconciled"
                      />
                    ) : (
                      <label>
                        Result in RIWAY{" "}
                        <select name="disposition" required defaultValue="">
                          <option value="" disabled>
                            Choose a verified result
                          </option>
                          <option value="adjusted">
                            Adjustment recorded in RIWAY
                          </option>
                          <option value="no_change">
                            RIWAY confirmed no change
                          </option>
                        </select>
                      </label>
                    )}
                    <label>
                      {final
                        ? "Cumulative refund reviewed in RIWAY"
                        : "Verified refund amount"}{" "}
                      ({money(amount, refund.currency)}){" "}
                      <input
                        name="amount"
                        inputMode="decimal"
                        required
                        maxLength={18}
                      />
                    </label>
                    <label>
                      RIWAY acknowledgement reference{" "}
                      <input
                        name="reference"
                        minLength={5}
                        maxLength={160}
                        required
                      />
                    </label>
                    <label className="checkbox">
                      <input name="confirmed" type="checkbox" required />
                      <span>
                        I verified this amount and result in RIWAY’s
                        authoritative system.
                      </span>
                    </label>
                  </StaffActionForm>
                )}
              </article>
            );
          })}
          {(page > 1 || page * 25 < parsed.data.total) && (
            <nav aria-label="Refund pages" className="tab-links">
              {page > 1 && (
                <Link href={`?market=${market}&page=${page - 1}`}>
                  Previous page
                </Link>
              )}
              <span>Page {page}</span>
              {page * 25 < parsed.data.total && (
                <Link href={`?market=${market}&page=${page + 1}`}>
                  Next page
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
