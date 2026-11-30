import Link from "@/components/localized-link";
import { StaffActionForm } from "@/components/staff-action-form";
import {
  approveTestTickets,
  closeTestTickets,
  reconcileTestTicket,
} from "@/app/admin/events/actions";
import { startTestTicket } from "@/app/events/ticket-actions";
import { money } from "@/lib/domain";
import type { TestTicketView } from "@/lib/test-event-tickets";

const statusText = {
  pending: "Seat reserved · awaiting verified payment",
  paid: "Payment verified · ticket confirmed",
  expired: "Checkout expired",
  refunded: "Refund verified · registration cancelled",
};

export function BuyerTestTickets({
  event,
  slug,
  tickets,
  canPay,
  signedIn,
  verifiedContact,
}: {
  event: string;
  slug: string;
  tickets: TestTicketView;
  canPay: boolean;
  signedIn: boolean;
  verifiedContact: boolean;
}) {
  const latest = tickets.tickets[0];
  return (
    <section className="panel stack">
      <h2>Sandbox ticket</h2>
      <p>{money(tickets.amountMinor, tickets.currency)} per attendee</p>
      <p>{tickets.terms}</p>
      {latest && (
        <p>
          <strong>{statusText[latest.status]}</strong>
        </p>
      )}
      {latest && <p>Ticket reference {latest.id}</p>}
      {latest?.status === "paid" ? (
        <Link href="/support">
          Contact support about this ticket or a refund
        </Link>
      ) : !tickets.open ? (
        <p>New ticket sales have closed.</p>
      ) : !canPay ? (
        <p>Sandbox checkout is unavailable.</p>
      ) : !signedIn ? (
        <Link href={`/auth/login?next=/events/${slug}`}>Sign in to book</Link>
      ) : !verifiedContact ? (
        <p>Verify your account email to book.</p>
      ) : (
        <StaffActionForm
          action={startTestTicket}
          submit={
            latest?.status === "pending"
              ? "Resume test checkout"
              : "Reserve and pay in sandbox"
          }
        >
          <input type="hidden" name="event" value={event} />
          <input type="hidden" name="amount" value={tickets.amountMinor} />
          <label className="check">
            <input type="checkbox" name="accepted" required /> I accept the
            sandbox ticket terms.
          </label>
        </StaffActionForm>
      )}
    </section>
  );
}

export function StaffTestTickets({
  event,
  data,
  canApprove,
  page,
}: {
  event: string;
  data: TestTicketView | null;
  canApprove: boolean;
  page: number;
}) {
  if (!data && !canApprove) return null;
  return (
    <section className="stack">
      <h2>Sandbox ticket ledger</h2>
      {!data ? (
        <StaffActionForm
          action={approveTestTickets}
          submit="Approve sandbox ticket sales"
        >
          <input type="hidden" name="id" value={event} />
          <label>
            Test price in market currency{" "}
            <input name="amount" inputMode="decimal" required />
          </label>
          <label>
            Reviewed ticket terms{" "}
            <textarea name="terms" minLength={20} maxLength={4000} required />
          </label>
          <label>
            Approval reference{" "}
            <input name="reference" minLength={5} maxLength={120} required />
          </label>
          <label className="check">
            <input type="checkbox" name="approved" required /> I confirm this
            event is for sandbox ticket sales.
          </label>
        </StaffActionForm>
      ) : (
        <>
          <p>
            {money(data.amountMinor, data.currency)} · Approval{" "}
            {data.approvalReference} · {data.total} ticket records
          </p>
          {data.closed ? (
            <p>New sales closed.</p>
          ) : (
            <StaffActionForm
              action={closeTestTickets}
              submit="Close new ticket sales"
            >
              <input type="hidden" name="id" value={event} />
              <label className="check">
                <input type="checkbox" name="confirmed" required /> I confirm
                closure of new ticket sales.
              </label>
            </StaffActionForm>
          )}
          {data.tickets.map((ticket) => (
            <article className="panel stack" key={ticket.id}>
              <p>
                <strong>{statusText[ticket.status]}</strong> · {ticket.id}
              </p>
              {ticket.sessionId && <p>Checkout reference {ticket.sessionId}</p>}
              {ticket.paymentId && <p>Payment reference {ticket.paymentId}</p>}
              {ticket.refundId && <p>Refund reference {ticket.refundId}</p>}
              {(ticket.status === "pending" || ticket.status === "paid") && (
                <StaffActionForm
                  action={reconcileTestTicket}
                  submit={
                    ticket.status === "pending"
                      ? "Reconcile Stripe test checkout"
                      : "Verify Stripe test refund"
                  }
                >
                  <input type="hidden" name="ticket" value={ticket.id} />
                  <input
                    type="hidden"
                    name="type"
                    value={ticket.status === "pending" ? "checkout" : "refund"}
                  />
                  <label>
                    Stripe test reference{" "}
                    <input
                      name="reference"
                      defaultValue={
                        ticket.status === "pending"
                          ? (ticket.sessionId ?? "")
                          : ""
                      }
                      maxLength={190}
                      required
                    />
                  </label>
                  <label className="check">
                    <input type="checkbox" name="verified" required /> I
                    verified the test reference in Stripe.
                  </label>
                </StaffActionForm>
              )}
            </article>
          ))}
          <nav aria-label="Ticket ledger pages">
            {page > 0 && (
              <Link
                href={`/admin/events?event=${event}&ticketsPage=${page - 1}`}
              >
                Previous tickets
              </Link>
            )}
            {(page + 1) * 25 < data.total && (
              <Link
                href={`/admin/events?event=${event}&ticketsPage=${page + 1}`}
              >
                Next tickets
              </Link>
            )}
          </nav>
        </>
      )}
    </section>
  );
}
