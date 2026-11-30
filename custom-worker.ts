// @ts-ignore OpenNext generates this module during the Cloudflare build.
import handler from "./.open-next/worker.js";
import { runNotificationSchedule } from "./deployment/scheduled-notifications";
import { runPaymentSchedule } from "./deployment/scheduled-payments";
import { runCompensationSchedule } from "./deployment/scheduled-compensation";
import { runRefundSchedule } from "./deployment/scheduled-refunds";
import { observeScheduledWorker } from "./deployment/worker-observation";
export default {
  ...handler,
  scheduled(
    controller: { scheduledTime: number },
    env: Parameters<typeof runNotificationSchedule>[0] &
      Parameters<typeof runPaymentSchedule>[0] &
      Parameters<typeof runCompensationSchedule>[0] &
      Parameters<typeof runRefundSchedule>[0] &
      Parameters<typeof observeScheduledWorker>[0],
    ctx: { waitUntil(promise: Promise<unknown>): void },
  ) {
    const scheduledTime = controller.scheduledTime;
    ctx.waitUntil(
      observeScheduledWorker(env, "email", scheduledTime, () =>
        runNotificationSchedule(env),
      ),
    );
    ctx.waitUntil(
      observeScheduledWorker(env, "payments", scheduledTime, () =>
        runPaymentSchedule(env),
      ),
    );
    ctx.waitUntil(
      observeScheduledWorker(env, "compensation", scheduledTime, () =>
        runCompensationSchedule(env),
      ),
    );
    ctx.waitUntil(
      observeScheduledWorker(env, "refunds", scheduledTime, () =>
        runRefundSchedule(env),
      ),
    );
  },
};
