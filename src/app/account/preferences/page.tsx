import { z } from "zod";
import { requireSession } from "@/lib/data";
import { StaffActionForm } from "@/components/staff-action-form";
import { marketSchema, markets } from "@/lib/domain";
import { saveReorderPreference } from "./actions";
export const metadata = { title: "Communication preferences" };
export default async function Preferences() {
  const { client } = await requireSession();
  const [{ data, error }, restrictions] = await Promise.all([
    client.rpc("my_reorder_preference"),
    client.rpc("my_reminder_restrictions"),
  ]);
  const result = z
    .object({
      emailEnabled: z.boolean(),
      revision: z.number().int(),
      consentVersion: z.literal("reorder-email-v1"),
    })
    .safeParse(data);
  const restrictedMarkets = marketSchema
    .array()
    .max(3)
    .safeParse(restrictions.data);
  return (
    <div className="stack">
      <h2>Communication preferences</h2>
      <p>
        Reorder reminders are optional. Transactional order, account and booking
        messages are separate. Use a reminder to review a previous order or a
        replenishment schedule. You choose whether to place an order and pay.
      </p>
      {error || !result.success ? (
        <p>Preferences are unavailable. Please try later or contact support.</p>
      ) : (
        <StaffActionForm
          action={saveReorderPreference}
          submit="Save preferences"
        >
          <input type="hidden" name="revision" value={result.data.revision} />
          <input type="hidden" name="version" value="reorder-email-v1" />
          <label className="check">
            <input
              type="checkbox"
              name="email"
              defaultChecked={result.data.emailEnabled}
            />
            Email me a reorder reminder for eligible purchases and replenishment
            schedules based on RIWAY-approved product timing. I can stop these
            emails here or through their unsubscribe link.
          </label>
        </StaffActionForm>
      )}
      {restrictedMarkets.success && restrictedMarkets.data.length > 0 && (
        <p className="notice">
          Optional reminders are paused by a privacy restriction in{" "}
          {restrictedMarkets.data
            .map((market) => markets[market].name)
            .join(", ")}
          .
        </p>
      )}
      {(!restrictedMarkets.success || restrictions.error) && (
        <p className="small muted">
          Privacy restriction status is temporarily unavailable.
        </p>
      )}
      <p className="small muted">
        SMS and messaging reminders are not available until those delivery
        channels and their consent wording are approved.
      </p>
    </div>
  );
}
