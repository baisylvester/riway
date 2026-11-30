import { z } from "zod";
import {
  beginTestMandate,
  revokeTestMandate,
} from "@/app/account/replenishment/actions";
import { money } from "@/lib/domain";
import { myTestMandateSchema } from "@/lib/replenishment-mandates";
import { StaffActionForm } from "./staff-action-form";

type Entry = z.infer<typeof myTestMandateSchema>;
const holds = {
  review_required:
    "Review this renewal yourself. The current order no longer meets the test mandate conditions.",
  provider_declined:
    "Stripe could not complete the sandbox payment. Review the renewal or revoke this mandate and set up a new test payment method.",
  provider_review:
    "The test payment outcome requires review. Check the open order before paying again.",
  payment_disabled:
    "Scheduled test charging is disabled. Review the renewal yourself.",
} as const;

export function ReplenishmentMandate({
  entry,
  revision,
  canStart,
}: {
  entry: Entry;
  revision: number;
  canStart: boolean;
}) {
  const { policy, mandate, scheduleId } = entry;
  const ongoing =
    mandate?.state === "pending" || mandate?.state === "authorized";
  if (!canStart && !ongoing) return null;
  return (
    <section className="panel stack">
      <h4>Sandbox payment mandate</h4>
      {mandate?.state === "authorized" && (
        <p>
          {mandate.usable
            ? "Test payment method verified."
            : mandate.blockReason
              ? holds[mandate.blockReason]
              : "Test payment method is on hold."}
        </p>
      )}
      {mandate?.state === "pending" && (
        <p>Waiting for Stripe sandbox verification.</p>
      )}
      {mandate?.state === "expired" && <p>Your previous setup expired.</p>}
      {mandate?.state === "rejected" && (
        <p>Stripe did not verify a supported test card.</p>
      )}
      {canStart && policy && mandate?.state !== "authorized" && (
        <>
          <p>
            Sandbox terms {policy.version} · Maximum{" "}
            {money(policy.maxMinor, policy.currency)} per cycle.
          </p>
          <p className="content-body">{policy.terms}</p>
          <StaffActionForm
            action={beginTestMandate}
            submit={
              mandate?.state === "pending"
                ? "Continue test setup"
                : "Set up a test payment method"
            }
          >
            <input name="id" type="hidden" value={scheduleId} />
            <input name="revision" type="hidden" value={revision} />
            <input name="policy" type="hidden" value={policy.id} />
            <input name="version" type="hidden" value={policy.version} />
            <label className="checkbox">
              <input name="consent" type="checkbox" required />
              <span>
                I authorize the sandbox payment method under these terms and
                spending limit.
              </span>
            </label>
          </StaffActionForm>
        </>
      )}
      {ongoing && (
        <StaffActionForm
          action={revokeTestMandate}
          submit="Revoke sandbox mandate"
        >
          <input name="id" type="hidden" value={scheduleId} />
          <label className="checkbox">
            <input name="confirmed" type="checkbox" required />
            <span>I want to revoke this sandbox authorization.</span>
          </label>
        </StaffActionForm>
      )}
    </section>
  );
}
