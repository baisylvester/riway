import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { clerkClient } from "@clerk/nextjs/server";
import {
  EmailDeliveryError,
  emailProvider,
  notificationContent,
  type Notification,
  reportDate,
} from "@/services/resend-email";
import { failure } from "@/lib/http";
import { notificationConfiguration } from "@/lib/notification-config";
import { observationScope } from "../../../../../deployment/worker-observation";
export async function POST(request: Request) {
  const secret = process.env.NOTIFICATION_WORKER_SECRET;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    !secret ||
    secret.length < 32 ||
    !url ||
    !key ||
    process.env.EMAIL_PROVIDER !== "resend"
  )
    return failure("Notification worker is not configured.", 503);
  const received = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  )
    return failure("Unauthorized", 401);
  // Reject incomplete setup before claiming jobs or consuming their retry budget.
  const configuration = notificationConfiguration(process.env);
  if (configuration.issues.length)
    return failure("Notification delivery configuration is incomplete.", 503);
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let provider;
  try {
    provider = emailProvider();
  } catch {
    return failure("Email delivery is not configured.", 503);
  }
  const hour = Number(process.env.LOW_INVENTORY_REPORT_HOUR || 9);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23)
    return failure("Invalid inventory report schedule.", 503);
  let day;
  try {
    day = reportDate(
      new Date(),
      process.env.LOW_INVENTORY_REPORT_TIMEZONE || "Asia/Shanghai",
      hour,
    );
  } catch {
    return failure("Invalid inventory report timezone.", 503);
  }
  if (day) {
    const reports = await client.rpc("queue_low_inventory_reports", {
      report_day: day,
    });
    if (reports.error)
      return failure("Inventory report queue is unavailable.", 503);
    // Due weekly/monthly sales reports for subscribed staff; idempotent per period.
    const sales = await client.rpc("queue_sales_reports", { report_day: day });
    if (sales.error) return failure("Sales report queue is unavailable.", 503);
    // Daily corporate checkout-stock alerts for subscribed market staff.
    const stock = await client.rpc("queue_corporate_low_stock", {
      report_day: day,
    });
    // Until migration 20261124090000 is applied the function does not exist;
    // skip only this optional queue so existing notifications keep flowing.
    // Any other failure still stops the run before jobs are claimed.
    if (
      stock.error &&
      !["PGRST202", "42883"].includes(String(stock.error.code ?? ""))
    )
      return failure("Low-stock alert queue is unavailable.", 503);
  }
  const reorders = await client.rpc("queue_reorder_reminders");
  if (
    reorders.error &&
    !["PGRST202", "42883"].includes(String(reorders.error.code ?? ""))
  )
    return failure("Reorder reminders are unavailable.", 503);
  const replenishment = await client.rpc("queue_replenishment_reminders");
  if (
    replenishment.error &&
    !["PGRST202", "42883"].includes(String(replenishment.error.code ?? ""))
  )
    return failure("Replenishment reminders are unavailable.", 503);
  const consultations = await client.rpc("queue_consultation_reminders");
  if (
    consultations.error &&
    !["PGRST202", "42883"].includes(String(consultations.error.code ?? ""))
  )
    return failure("Consultation reminders are unavailable.", 503);
  const alertScope =
    process.env.OPERATIONS_INCIDENT_EMAIL === "true"
      ? observationScope()
      : null;
  if (alertScope) {
    try {
      const alerts = await client.rpc("queue_worker_alerts", {
        p_deployment: alertScope,
      });
      if (alerts.error) throw Error("Worker alert queue unavailable.");
    } catch {
      console.warn(JSON.stringify({ event: "worker_alert_queue_unavailable" }));
    }
  }
  const { data: jobs, error } = await client.rpc("claim_notifications");
  if (error || !Array.isArray(jobs))
    return failure("Notification queue is unavailable.", 503);
  let sent = 0,
    failed = 0;
  for (const job of jobs) {
    let outcome = "retry",
      reference: string | null = null;
    try {
      const authorized = await client.rpc("notification_authorized", {
        job: job.id,
        token: job.lease,
      });
      if (authorized.error)
        throw new Error("Notification authorization unavailable");
      const noticeEnabled =
        job.kind === "test_renewal_payment_failed"
          ? process.env.REPLENISHMENT_STRIPE_TEST_FAILURE_NOTICES === "true"
          : job.kind === "test_event_ticket_paid" ||
              job.kind === "test_event_ticket_refunded"
            ? process.env.EVENT_TICKETS_STRIPE_TEST_NOTICES === "true"
            : job.kind === "worker_incident_alert"
              ? !!alertScope && job.context?.deployment === alertScope
              : true;
      if (authorized.data !== true || !noticeEnabled) {
        const result = await client.rpc("finish_notification", {
          job: job.id,
          token: job.lease,
          result: "suppressed",
          reference: null,
        });
        if (result.error || result.data !== true) failed++;
        continue;
      }
      let to = job.recipient as string | null;
      if (!to) {
        const contact = await client.rpc("notification_contact", {
          u: job.user_id,
        });
        if (contact.error) throw new Error("Contact lookup failed");
        if (
          process.env.AUTH_PROVIDER === "clerk" &&
          contact.data?.clerk_issuer === process.env.CLERK_ISSUER_URL &&
          contact.data?.clerk_subject
        ) {
          const account = await (
            await clerkClient()
          ).users.getUser(contact.data.clerk_subject);
          const primary = account.emailAddresses.find(
            (e) =>
              e.id === account.primaryEmailAddressId &&
              e.verification?.status === "verified",
          );
          to = primary?.emailAddress || null;
        } else if (process.env.AUTH_PROVIDER !== "clerk")
          to = contact.data?.native_email || null;
        if (to) {
          const saved = await client.rpc("prepare_notification", {
            job: job.id,
            token: job.lease,
            destination: to,
          });
          if (saved.error || !saved.data)
            throw new Error("Recipient persistence failed");
          to = saved.data;
        }
      }
      if (!to) outcome = "suppressed";
      else {
        const content = notificationContent({
          type: job.kind,
          reference: job.reference,
          tenantId: job.tenant_id,
          context: job.context,
        } as Notification);
        if (
          job.kind === "reorder_reminder" ||
          job.kind === "replenishment_reminder" ||
          job.kind === "test_renewal_payment_failed" ||
          job.kind === "test_event_ticket_paid" ||
          job.kind === "test_event_ticket_refunded" ||
          job.kind === "worker_incident_alert"
        ) {
          const stillAuthorized = await client.rpc("notification_authorized", {
            job: job.id,
            token: job.lease,
          });
          if (stillAuthorized.error)
            throw new Error("Notification authorization unavailable");
          if (stillAuthorized.data !== true) {
            const result = await client.rpc("finish_notification", {
              job: job.id,
              token: job.lease,
              result: "suppressed",
              reference: null,
            });
            if (result.error || result.data !== true) failed++;
            continue;
          }
        }
        const delivery = await client.rpc("prepare_notification_delivery", {
          p_job: job.id,
          p_lease: job.lease,
          p_mode: configuration.status,
        });
        if (delivery.error || !["ready", "suppressed"].includes(delivery.data))
          throw new Error("Delivery mode or suppression check unavailable.");
        if (delivery.data === "suppressed") outcome = "suppressed";
        else {
          const result = await provider.send({
            to: [to],
            idempotencyKey: `notification/${job.id}`,
            ...content,
            replyTo: process.env.RESEND_REPLY_TO || undefined,
          });
          outcome = "sent";
          reference = result.providerMessageId;
        }
      }
    } catch (error) {
      outcome =
        error instanceof EmailDeliveryError && !error.retryable
          ? "failed"
          : "retry";
    }
    const result = await client.rpc("finish_notification", {
      job: job.id,
      token: job.lease,
      result: outcome,
      reference,
    });
    if (result.error || result.data !== true) failed++;
    else if (outcome === "sent") sent++;
  }
  return Response.json(
    { processed: jobs.length, sent, persistenceFailures: failed },
    { status: failed ? 503 : 200, headers: { "Cache-Control": "no-store" } },
  );
}
