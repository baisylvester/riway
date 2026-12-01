"use client";
import { useActionState, useId } from "react";
import {
  saveProfile,
  saveAddress,
  sendSupport,
  registerEvent,
} from "@/app/actions";
import { markets, type Market } from "@/lib/domain";
export function ProfileForm({
  profile,
}: {
  profile: {
    full_name?: string;
    phone?: string;
    marketing_consent?: boolean;
  } | null;
}) {
  const statusId = useId();
  const [s, a, p] = useActionState(saveProfile, { message: "" });
  return (
    <form
      aria-describedby={statusId}
      aria-busy={p}
      action={a}
      className="panel stack"
    >
      <h2>Your profile</h2>
      <label>
        Full name
        <input
          aria-describedby={statusId}
          name="full_name"
          defaultValue={profile?.full_name}
          required
          minLength={2}
          maxLength={100}
        />
      </label>
      <label>
        Phone number
        <input
          aria-describedby={statusId}
          name="phone"
          defaultValue={profile?.phone}
          maxLength={25}
        />
      </label>
      <label className="checkbox">
        <input
          aria-describedby={statusId}
          type="checkbox"
          name="marketing_consent"
          defaultChecked={profile?.marketing_consent}
        />
        <span>I would like to receive approved RIWAY communications.</span>
      </label>
      <button className="button" disabled={p}>
        Save profile
      </button>
      <p id={statusId} role="status">
        {s.message}
      </p>
    </form>
  );
}
export function AddressForm() {
  const statusId = useId();
  const [s, a, p] = useActionState(saveAddress, { message: "" });
  return (
    <form
      aria-describedby={statusId}
      aria-busy={p}
      action={a}
      className="panel stack"
    >
      <h2>Add an address</h2>
      <div className="form-grid">
        {[
          ["full_name", "Full name"],
          ["phone", "Phone"],
          ["line1", "Street address"],
          ["city", "City"],
          ["postal_code", "Postal code"],
        ].map(([n, l]) => (
          <label key={n}>
            {l}
            <input
              aria-describedby={statusId}
              name={n}
              required
              maxLength={n === "line1" ? 200 : 100}
            />
          </label>
        ))}
        <label>
          Country
          <select aria-describedby={statusId} name="country">
            {Object.entries(markets).map(([c, v]) => (
              <option value={c} key={c}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button className="button" disabled={p}>
        Save address
      </button>
      <p id={statusId} role="status">
        {s.message}
      </p>
    </form>
  );
}
export function SupportForm({
  market,
  fromAssistant = false,
}: {
  market: Market;
  fromAssistant?: boolean;
}) {
  const statusId = useId();
  const [s, a, p] = useActionState(sendSupport, { message: "" });
  return (
    <form
      aria-describedby={statusId}
      aria-busy={p}
      action={a}
      className="panel stack"
    >
      <h2>How can we help?</h2>
      <p className="small muted">Sign in to send and track a request.</p>
      {fromAssistant && (
        <p>
          Describe your question for RIWAY support. Your assistant conversation
          is kept out of this request unless you add it.
        </p>
      )}
      <input type="hidden" name="market" value={market} />
      <label>
        Subject
        <input
          aria-describedby={statusId}
          name="subject"
          defaultValue={
            fromAssistant ? "Product assistant follow-up" : undefined
          }
          required
          minLength={5}
          maxLength={160}
        />
      </label>
      <label>
        Your message
        <textarea
          aria-describedby={statusId}
          name="message"
          required
          minLength={20}
          maxLength={4000}
        />
      </label>
      <button className="button" disabled={p}>
        Send support request
      </button>
      <p id={statusId} role="status">
        {s.message}
      </p>
    </form>
  );
}
export function EventRegistration({ id }: { id: string }) {
  const statusId = useId();
  const [s, a, p] = useActionState(registerEvent, { message: "" });
  return (
    <form aria-describedby={statusId} aria-busy={p} action={a}>
      <input type="hidden" name="event_id" value={id} />
      <button className="button" disabled={p}>
        Register for event
      </button>
      <p id={statusId} role="status">
        {s.message}
      </p>
    </form>
  );
}
