import { z } from "zod";
import Link from "@/components/localized-link";
import { StaffActionForm } from "@/components/staff-action-form";
import { session } from "@/lib/data";
import { riwayVolumeTarget } from "@/lib/riway-reconciliation";
import { reconcileRiwayVolume } from "./actions";

export const metadata = { title: "RIWAY acknowledgement reconciliation" };

export default async function RiwayAcknowledgements({
  searchParams,
}: {
  searchParams: Promise<{ event?: string }>;
}) {
  const id = z.uuid().safeParse((await searchParams).event);
  const { client } = await session();
  const result = id.success
    ? await client.rpc("staff_riway_volume_ack_target", { p_event: id.data })
    : null;
  const parsed = riwayVolumeTarget.safeParse(result?.data);
  const record = parsed.data;
  return (
    <section className="stack">
      <h1>RIWAY acknowledgement reconciliation</h1>
      <Link href="/admin/compensation">RIWAY volume sync</Link>
      <p>
        Use this page when RIWAY confirms it accepted a delivery and the website
        lacks the acknowledgement.
      </p>
      <form method="get" className="admin-actions">
        <label>
          Volume event ID{" "}
          <input
            name="event"
            defaultValue={id.data}
            minLength={36}
            maxLength={36}
            required
          />
        </label>
        <button className="button button-outline">Find event</button>
      </form>
      {id.success && !record && (
        <p>Event unavailable to this market reviewer.</p>
      )}
      {record && (
        <article className="panel stack">
          <h2>
            {record.eventType === "order_paid"
              ? "Paid order volume"
              : "Order volume reversal"}
          </h2>
          <p>
            Market {record.market} · {record.attempts} delivery attempts ·{" "}
            {record.status}
          </p>
          <p>
            Expected external reference{" "}
            <code style={{ overflowWrap: "anywhere" }}>
              {record.externalReference}
            </code>
          </p>
          <p>
            Frozen total {record.amountMinor} minor units · {record.currency}
          </p>
          {record.attempts > 0 && record.status !== "acknowledged" && (
            <StaffActionForm
              action={reconcileRiwayVolume}
              submit="Record RIWAY acknowledgement"
            >
              <input type="hidden" name="event" value={record.id} />
              <label>
                External reference on the RIWAY record{" "}
                <input name="external" maxLength={80} required />
              </label>
              <label>
                Total in minor units on the RIWAY record{" "}
                <input
                  name="amount"
                  inputMode="numeric"
                  maxLength={16}
                  required
                />
              </label>
              <label>
                Currency on the RIWAY record{" "}
                <select name="currency" required defaultValue="">
                  <option value="">Choose currency</option>
                  <option>PHP</option>
                  <option>SGD</option>
                  <option>MYR</option>
                </select>
              </label>
              <label>
                RIWAY acknowledgement reference{" "}
                <input
                  name="reference"
                  minLength={5}
                  maxLength={200}
                  required
                />
              </label>
              <label className="check">
                <input name="confirmed" type="checkbox" required /> I verified
                acceptance and the frozen event facts in RIWAY.
              </label>
            </StaffActionForm>
          )}
        </article>
      )}
    </section>
  );
}
