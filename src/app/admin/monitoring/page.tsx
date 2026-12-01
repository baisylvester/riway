import { observationScope } from "../../../../deployment/worker-observation";
import { z } from "zod";
import { StaffActionForm } from "@/components/staff-action-form";
import { session } from "@/lib/data";
import { marketSchema, markets, type Market } from "@/lib/domain";
import {
  integrationHealthSchema,
  queueLabels,
  workerAlertSchema,
  workerLabels,
  workerStatus,
} from "@/lib/integration-health";
import { saveWorkerAlert } from "./actions";

export const metadata = { title: "Integration monitoring" };

function utc(value: string | null | undefined) {
  return value
    ? new Date(value).toISOString().slice(0, 19).replace("T", " ")
    : "—";
}

export default async function Monitoring({
  searchParams,
}: {
  searchParams: Promise<{ market?: string }>;
}) {
  const { client, user } = await session();
  const { market: selected } = await searchParams;
  const { data: roles } = await client
    .from("staff_roles")
    .select("market")
    .eq("user_id", user?.id ?? "")
    .in("role", ["admin", "operations"]);
  const allowed = [
    ...new Set(
      (roles ?? [])
        .map((role) => marketSchema.safeParse(role.market))
        .flatMap((parsed) => (parsed.success ? [parsed.data] : [])),
    ),
  ].sort();
  const market = allowed.includes(selected as Market)
    ? (selected as Market)
    : allowed[0];
  const deployment = observationScope();
  const configuredMinutes = Number(
    process.env.OPERATIONS_HEARTBEAT_STALE_MINUTES,
  );
  const staleMinutes =
    Number.isInteger(configuredMinutes) &&
    configuredMinutes >= 2 &&
    configuredMinutes <= 60
      ? configuredMinutes
      : 5;
  const response = market
    ? await client.rpc("staff_integration_health", {
        p_market: market,
        p_deployment: deployment,
      })
    : null;
  const health = integrationHealthSchema.safeParse(response?.data);
  const delivery =
    health.success && market
      ? z
          .array(
            z.object({
              mode: z.enum(["test", "live"]),
              outcome: z.enum([
                "accepted",
                "delayed",
                "delivered",
                "bounced",
                "hard_bounce",
                "complained",
                "suppressed",
                "failed",
              ]),
              total: z.number().int().nonnegative(),
            }),
          )
          .safeParse(
            (await client.rpc("staff_resend_delivery", { p_market: market }))
              .data,
          )
      : null;
  const alerts =
    market && deployment && health.success
      ? z
          .array(workerAlertSchema)
          .max(4)
          .safeParse(
            (
              await client.rpc("my_worker_alert_subscriptions", {
                p_market: market,
                p_deployment: deployment,
              })
            ).data,
          )
      : null;
  return (
    <div className="stack">
      <h1>Integration monitoring</h1>
      {!allowed.length ? (
        <p className="notice">
          Market administrator or operations access with second-step
          verification is required.
        </p>
      ) : (
        <form method="get" className="admin-actions">
          <label>
            Market
            <select name="market" defaultValue={market}>
              {allowed.map((value) => (
                <option key={value} value={value}>
                  {markets[value].name}
                </option>
              ))}
            </select>
          </label>
          <button className="button button-outline">Refresh status</button>
        </form>
      )}
      {market && (!health.success || response?.error) && (
        <p className="notice">
          Integration status could not be verified. Check the database
          connection, migration, and market role.
        </p>
      )}
      {health.success && !response?.error && (
        <>
          <p className="small muted">
            Checked at {utc(health.data.checkedAt)} UTC.
          </p>
          <h2>Email delivery</h2>
          <p className="small muted">
            Market notifications submitted in the past seven days. Accepted
            messages are awaiting a verified delivery outcome.
          </p>
          {delivery?.success ? (
            delivery.data.length ? (
              <ul>
                {delivery.data.map(({ mode, outcome, total }) => (
                  <li key={mode + outcome}>
                    {mode === "test" ? "Test" : "Live"} ·{" "}
                    {outcome.replaceAll("_", " ")} · {total}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No market notifications were submitted in this period.</p>
            )
          ) : (
            <p>Delivery status is unavailable.</p>
          )}
          <h2>Scheduled workers</h2>
          {deployment ? (
            <>
              <p className="small muted">
                Heartbeat scope {deployment}. A run is late after {staleMinutes}{" "}
                minutes without a recorded observation. Times are UTC.
              </p>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Worker</th>
                      <th scope="col">Status</th>
                      <th scope="col">Scheduled for</th>
                      <th scope="col">Last success</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      Object.entries(workerLabels) as [
                        keyof typeof workerLabels,
                        string,
                      ][]
                    ).map(([key, label]) => {
                      const worker = health.data.workers.find(
                        (item) => item.key === key,
                      );
                      return (
                        <tr key={key}>
                          <th scope="row">{label}</th>
                          <td>
                            {workerStatus(
                              worker,
                              health.data.checkedAt,
                              staleMinutes,
                            )}
                          </td>
                          <td>{utc(worker?.lastScheduledAt)}</td>
                          <td>{utc(worker?.lastSuccessAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p>Worker heartbeat collection is disabled for this deployment.</p>
          )}
          {market && deployment && alerts?.success && (
            <section className="stack">
              <h2>Worker incident emails</h2>
              <p>
                Alerts use your verified staff email. One message is queued per
                incident while you have access. Email delivery must be enabled
                for this deployment.
              </p>
              {health.data.workers.length > 0 && (
                <div className="panel">
                  <StaffActionForm
                    action={saveWorkerAlert}
                    submit="Save incident email"
                  >
                    <input type="hidden" name="market" value={market} />
                    <input type="hidden" name="action" value="subscribe" />
                    <label>
                      Observed worker{" "}
                      <select name="worker">
                        {health.data.workers.map((entry) => (
                          <option key={entry.key} value={entry.key}>
                            {workerLabels[entry.key]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Minutes without a successful run{" "}
                      <input
                        type="number"
                        name="threshold"
                        min={2}
                        max={60}
                        defaultValue={staleMinutes}
                        required
                      />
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
                      <input type="checkbox" name="approved" required /> Use my
                      verified staff email for this alert.
                    </label>
                  </StaffActionForm>
                </div>
              )}
              {alerts.data.map((alert) => (
                <article className="panel" key={alert.worker}>
                  <h3>{workerLabels[alert.worker]}</h3>
                  <p>
                    {alert.threshold} minutes · Approval{" "}
                    {alert.approvalReference}
                  </p>
                  {alert.incidentOpenedAt && (
                    <p>
                      Open incident since {utc(alert.incidentOpenedAt)} UTC.
                    </p>
                  )}
                  <StaffActionForm
                    action={saveWorkerAlert}
                    submit="Stop this incident email"
                  >
                    <input type="hidden" name="market" value={market} />
                    <input type="hidden" name="worker" value={alert.worker} />
                    <input type="hidden" name="action" value="withdraw" />
                    <label className="check">
                      <input type="checkbox" name="approved" required /> Stop
                      sending this worker alert to me.
                    </label>
                  </StaffActionForm>
                </article>
              ))}
            </section>
          )}
          <h2>Market queues</h2>
          <p className="small muted">
            Counts reflect the connected database. Payment and refund rows
            identify the gateway mode. Email counts cover jobs with a recorded
            market. Review includes RIWAY business holds.
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Queue</th>
                  <th scope="col">Waiting</th>
                  <th scope="col">Due</th>
                  <th scope="col">Review</th>
                  <th scope="col">Recent failures</th>
                  <th scope="col">Oldest due (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {health.data.queues.map((queue) => (
                  <tr key={queue.key}>
                    <th scope="row">{queueLabels[queue.key]}</th>
                    <td>{queue.waiting}</td>
                    <td>{queue.due}</td>
                    <td>{queue.review}</td>
                    <td>{queue.recentFailures}</td>
                    <td>{utc(queue.oldestDueAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
