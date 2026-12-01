import Link from "@/components/localized-link";
import { StaffActionForm } from "@/components/staff-action-form";
import { currentMarket, session } from "@/lib/data";
import { marketSchema, markets } from "@/lib/domain";
import { staffTestTax } from "@/lib/test-checkout-tax";
import { saveTestCheckoutTax } from "./actions";

export const metadata = { title: "Sandbox checkout tax" };

export default async function TestCheckoutTax({
  searchParams,
}: {
  searchParams: Promise<{ market?: string }>;
}) {
  const requested = marketSchema.safeParse((await searchParams).market);
  const market = requested.success ? requested.data : await currentMarket();
  const { client } = await session();
  const result = await client.rpc("staff_test_checkout_tax", {
    p_market: market,
  });
  const policy = staffTestTax.safeParse(result.data);
  const current = policy.success ? policy.data.current : null;
  return (
    <section className="stack">
      <h1>Sandbox checkout tax</h1>
      <Link href="/admin/billing">Billing documents</Link>
      <form method="get" className="admin-actions">
        <label>
          Market{" "}
          <select name="market" defaultValue={market}>
            {Object.entries(markets).map(([code, entry]) => (
              <option key={code} value={code}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <button className="button button-outline">Show policy</button>
      </form>
      {!policy.success ? (
        <p>Market administrator or compliance access is required.</p>
      ) : !policy.data.enabled ? (
        <p>The tax pilot is disabled for this market.</p>
      ) : (
        <>
          <p>
            Rates are included in product prices and rounded per discounted
            basket line. Orders using this policy are test-only.
          </p>
          {current && (
            <p>
              Current version <strong>{current.version}</strong> ·{" "}
              {current.reference}
            </p>
          )}
          <StaffActionForm
            action={saveTestCheckoutTax}
            submit="Publish sandbox tax policy"
          >
            <input type="hidden" name="market" value={market} />
            <input type="hidden" name="prior" value={current?.id ?? ""} />
            <label>
              New policy version{" "}
              <input required name="version" minLength={3} maxLength={80} />
            </label>
            <label>
              Finance approval reference{" "}
              <input required name="reference" minLength={5} maxLength={120} />
            </label>
            <label>
              Product UUID and rate in basis points, separated by a comma
              <textarea
                name="rates"
                required
                maxLength={25000}
                rows={6}
                defaultValue={
                  (current &&
                    Object.entries(current.rates)
                      .map(([id, rate]) => `${id},${rate}`)
                      .join("\n")) ||
                  ""
                }
              />
            </label>
            <label className="check">
              <input type="checkbox" name="confirmed" required /> I verified
              these rates for an isolated checkout test.
            </label>
          </StaffActionForm>
          {current && (
            <StaffActionForm
              action={saveTestCheckoutTax}
              submit="Withdraw sandbox tax policy"
            >
              <input type="hidden" name="operation" value="withdraw" />
              <input type="hidden" name="market" value={market} />
              <input type="hidden" name="prior" value={current.id} />
              <label className="check">
                <input type="checkbox" name="confirmed" required /> I confirm
                withdrawal for new orders.
              </label>
            </StaffActionForm>
          )}
        </>
      )}
    </section>
  );
}
