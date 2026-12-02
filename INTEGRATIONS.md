# Future API integration handoff

## AI product assistant

In **Staff → Content**, create a **page** with a unique `assistant-` slug, the correct market and content language, and the approved text. Keep passages under 1,800 characters and put applicable claims qualifications in the same passage. Use the existing compliance publication workflow and schedule. The assistant searches the enabled language first, then English. It displays approved passages and links to the current published reference. Archive or schedule the end of a source to remove it from search and citations.

Apply the assistant source migration before enabling the hosted feature. Configure `AI_ASSISTANT_PROVIDER=openai`, `AI_ASSISTANT_MODEL`, the server-only `OPENAI_API_KEY`, and the approved `AI_PROVIDER_APPROVAL_REFERENCE`. Set `AI_DATA_SHARING_DISABLED=true` after confirming the provider account settings. Text requests send matched approved terms and candidate excerpts for source selection. The private order lookup and support form use website data. Confirm provider data controls and retention for the selected models separately. [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

To accept opt-in voice uploads, also configure `AI_TRANSCRIPTION_MODEL` and `AI_VOICE_ENABLED=true` after approving audio processing and retention. Check WebM and MP4 recording, permission refusal, transcript review, consent withdrawal and on-device voice playback with the supported physical devices. An already received recording is subject to the provider's retention controls. Disable voice with `AI_VOICE_ENABLED=false` or provider selection with `AI_ASSISTANT_PROVIDER=disabled` to roll back external calls. Owner order lookup and the support form remain available. [OpenAI transcription formats](https://developers.openai.com/api/docs/guides/speech-to-text)

## Email delivery and Magazine attribution

Apply the messaging and attribution migration before deploying the updated notification worker. In the designated Resend account, register `/api/webhooks/resend` on the isolated HTTPS environment. Subscribe to delivered, delivery delayed, bounced, complained, suppressed, and failed events. Provision `RESEND_WEBHOOK_SECRET` as a server-only secret. Use distinct endpoint secrets and isolated data for test and live. Verify a message with an allowlisted test recipient, then check its market in **Integration monitoring**. Provider acceptance is tracked separately from delivery. [Resend webhook verification](https://resend.com/docs/webhooks/verify-webhooks-requests)

A verified hard bounce, complaint, or provider suppression blocks optional reorder and renewal email to the same address in that delivery mode. Current account consent checks remain in place. The callback only retains the provider message ID, callback ID, outcome, mode, and event time. Previously accepted jobs without a recorded delivery mode stay outside the new report.

To enable first-party Magazine attribution on an approved environment, set `NEXT_PUBLIC_MAGAZINE_ANALYTICS=true` for both the build and runtime and configure the server database key. Visitors can opt into analytics and withdraw that choice through **Cookie settings**. Confirm the published cookie notice describes the aggregate counts. Staff see 30-day counts for approved links. Each total includes opted-in redirects across browsers and apps. Test the approved URLs in the Magazine app on iOS and Android before sign-off.

## RIWAY membership and volume reconciliation

The website can now review an existing member ID separately from a qualifying purchase. A customer in an enabled market requests verification at `/account/membership/verify` and receives a short-lived code. A market administrator or compliance reviewer records the code through the approved RIWAY identity process in `/admin/memberships/verify`. The database checks identity collisions and any existing website introduction against the confirmed RIWAY sponsor. The resulting identity evidence carries no member price or role entitlement.

The market approver records the approved process in `private.riway_member_review_markets` on the authorized target. The disposable sandbox enables PH with synthetic data. RIWAY's public member portal does not supply the private lookup, placement or enrolment contract. [RIWAY member portal](https://portal.riway.com/member/login.jsp?locale=zh_TW)

In Membership administration, a market administrator or compliance reviewer with verified MFA enters the member ID, sponsor member ID, market, tier code and reference observed in RIWAY. The database matches the sponsor, market and tier to the qualifying order, checks that the order remains paid, and records the evidence in the same transaction as activation. The same evidence can be replayed. Conflicting evidence and refunded qualifying orders require RIWAY review.

In RIWAY volume sync, an enrolment's order volume stays on hold until the verified member ID matches the queued facts. A never-attempted event can receive the confirmed member ID once. The reversal retains the original paid facts and waits for acknowledgement of that event. Historical mismatches stay visible on hold. Reconciliation can restore a missing reversal from a retained paid event, but it cannot reconstruct the paid side of an already refunded order.

`/admin/compensation/acknowledgements` lets market administrators and compliance staff reconcile confirmed RIWAY acceptance after an ambiguous delivery. The event must have a prior attempt and no active worker lease or hold. The external reference, currency and aggregate minor-unit total must match the frozen event. Exact repeats are safe and conflicting evidence is refused.

The dispatcher treats a pending provider response as a retry. It requires an accepted reference to match the event's frozen external reference, market, currency, total, sponsor and customer member ID. Conflicting acceptance moves the event to staff review. A future adapter must derive these normalized facts from verified provider evidence or reconciliation.

For the provider phase, obtain the versioned RIWAY sandbox contracts for identity lookup, sponsor and placement, membership submission and status, and compensation submission, acknowledgement, reconciliation, reversal and partial adjustment. Confirm request idempotency, safe retry rules, authentication and the test identities with the RIWAY integration owner. Compensation dispatch remains disabled until the RIWAY adapter is implemented and verified against its sandbox.

## Current proposal candidate — 25 November 2026

The current task authorizes completion work; the 2 November payment deferral below is historical, not a new task prohibition. Existing Stripe/Xendit and durable notification/compensation work from later merged releases is retained. Actual RIWAY member/volume/SSO contracts remain absent; disabled adapters are not completed integrations. The new OpenAI Responses/transcription adapter is real code but disabled and unaccepted without credentials, privacy approval and approved corpus. The real Stripe/Xendit refund adapters and verified callbacks are now supplied, with default-off minute dispatch/reconciliation; actual merchant/channel acceptance and approved policies remain pending. See [REFUNDS.md](REFUNDS.md). See [EXTERNAL-DEPENDENCIES.md](EXTERNAL-DEPENDENCIES.md) and [PROPOSAL-DELIVERY.md](PROPOSAL-DELIVERY.md) for current gates and configuration.

**User direction, 2026-11-02: skip payment features for now; client API documentation will follow.** No gateway was selected, no merchant account was created, no financial transaction was sent and no fake payment success is exposed.

## Ready seams

`src/services/integrations.ts` defines PaymentAdapter and MemberAdapter contracts. Disabled implementations throw a named IntegrationUnavailable error. The payment webhook route returns 503. Checkout always fails closed at the application boundary. Database order, item, reservation, price, approval and sponsor constraints are implemented and tested independently in rollback-only transactions.

`integration_events` is a starting record for durable processing. It is not a running queue worker, retry scheduler or completed outbox implementation. Before connecting a provider, implement delivery ownership, retries/backoff, dead-letter handling, idempotent external references, reconciliation and operational monitoring.

## Client information required

| Provider          | Required contract and decisions                                                                                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RIWAY members     | Authentication, sandbox URL, member lookup, verified sponsor/placement rules, qualifying-package tiers, enrollment inputs, consent versions, change/reconciliation strategy, rate limits and error codes                           |
| Compensation      | Accepted order-volume fields, decimal precision, order/refund/cancellation event contracts, external idempotency reference, acknowledgement/retry rules; calculations remain entirely with RIWAY                                   |
| Payment, deferred | Approved gateway and merchant markets, hosted/tokenized checkout, currency and method eligibility, signature algorithm/raw-body validation, event ordering, status API, refunds, sandbox credentials and settlement reconciliation |
| Courier           | Markets, service areas, rate/tax inputs, shipment/label contract, tracking webhook authentication, collection workflow and failure/cancellation rules                                                                              |
| Email/SMS         | Approved providers/templates, consent rules, sender registration, delivery events, retries and suppression handling                                                                                                                |
| SSO               | RIWAY identity provider, OIDC/SAML metadata, callback allowlist, verified account linking and role mapping                                                                                                                         |

Do not send production identities, addresses or orders to an unapproved provider. Do not guess API paths from these interfaces. The interfaces represent application needs, not claims that RIWAY already exposes matching endpoints.

## Next integration seams

`src/services/production-integrations.ts` contains server-only, fail-closed contracts for the planned provider phase:

- `StoreOwnerInventoryAdapter` for stock snapshots, reservations, releases, allocations, reconciliation, and signed webhooks.
- `TransactionalEmailProvider` for idempotent transactional messages, intended for Resend.
- `ObjectStorageProvider` for signed uploads/downloads and deletion, intended for Cloudflare R2.
- `integrationFlags()` for explicit rollout flags.

Clerk, Resend and R2 implementations now accompany these contracts; see `PROVIDER-IMPLEMENTATION.md` for setup and verification. Store-owner inventory is managed inside RIWAY first: RIWAY is the super admin and third-party store owners are tenants. External POS/API synchronization remains deferred until a concrete provider is selected. The Clerk identity bridge preserves UUID application identities and uses verified Supabase third-party JWTs plus a private issuer/subject mapping. Production defaults still use Supabase Auth/Storage and disable email/external inventory.

The existing local inventory model already includes on-hand/reserved quantities, movement records, reservations, expiry handling, row-level access controls, and admin adjustment UI. The store-owner adapter must be layered on top of that model; it must not trust browser quantities or overwrite local state without validated, idempotent reconciliation.

## Integration sequence

1. Review client documentation; resolve contract/business-rule gaps and data location.
2. Add versioned input/output schemas and sanitized fixtures from approved examples.
3. Implement a provider adapter in a server-only module with secret environment configuration, timeouts and redacted errors.
4. Validate existing members and reconcile authoritative sponsors before enabling membership-dependent orders. The current local referral record is a verified-introduction mechanism, not a replacement for RIWAY placement records.
5. Test duplicate submissions, malformed responses, timeouts, stale sponsor records, retries and reconciliation.
6. For payments, add raw-body signature verification, gateway status verification, amount/currency matching, unique event IDs, monotonic payment transitions and reservation conversion/release. Never mark paid from a browser redirect.
7. Implement taxes, shipping, qualifying-package mapping and versioned enrollment consent using approved policies.
8. Schedule reservation expiry and durable workers with alert ownership.
9. Run sandbox order-to-back-office and provider tests, then client UAT.
10. Enable a market only after policy, product registration, pricing, stock, terms, integrations and operational readiness are all approved. An environment flag alone cannot open checkout.

## Other deferred scope

Recurring subscriptions need confirmed intervals, skip/pause/cancel rules and a compatible merchant contract. Promotions require approved eligibility/timing/voucher rules. No arbitrary discount, commission, tax, refund or subscription policy has been encoded as an official RIWAY rule.
