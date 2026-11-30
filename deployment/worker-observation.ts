import { configuredSiteUrl } from "../src/lib/site-url";

type ObservationEnvironment = {
  OPERATIONS_MONITORING?: string;
  SITE_URL?: string;
  NEXT_PUBLIC_SITE_URL?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
};

type WorkerKey = "payments" | "refunds" | "email" | "compensation";

function httpsOrigin(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
      ? url
      : null;
  } catch {
    return null;
  }
}

export function observationScope(
  env: ObservationEnvironment = {
    OPERATIONS_MONITORING: process.env.OPERATIONS_MONITORING,
    SITE_URL: process.env.SITE_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  },
) {
  const host = httpsOrigin(configuredSiteUrl(env))?.hostname;
  return env.OPERATIONS_MONITORING === "true" &&
    host &&
    /^[a-z0-9][a-z0-9.-]{0,127}$/.test(host)
    ? host
    : null;
}

async function record(
  env: ObservationEnvironment,
  key: WorkerKey,
  outcome: "succeeded" | "failed" | "disabled",
  scheduledTime: number,
) {
  if (env.OPERATIONS_MONITORING !== "true") return;
  try {
    const scope = observationScope(env);
    const database = httpsOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
    const secret = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!scope || !database || !secret || !Number.isFinite(scheduledTime))
      throw new Error("Worker observation configuration unavailable");
    const response = await fetch(
      new URL("/rest/v1/rpc/record_integration_worker_observation", database),
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          apikey: secret,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_deployment: scope,
          p_worker: key,
          p_outcome: outcome,
          p_scheduled_at: new Date(scheduledTime).toISOString(),
        }),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    await response.body?.cancel();
    if (!response.ok) throw new Error("Worker observation rejected");
  } catch {
    console.warn(
      JSON.stringify({ event: "worker_observation_unavailable", worker: key }),
    );
  }
}

export async function observeScheduledWorker(
  env: ObservationEnvironment,
  key: WorkerKey,
  scheduledTime: number,
  run: () => Promise<true | undefined>,
) {
  try {
    const ran = await run();
    await record(env, key, ran ? "succeeded" : "disabled", scheduledTime);
  } catch (error) {
    await record(env, key, "failed", scheduledTime);
    throw error;
  }
}
