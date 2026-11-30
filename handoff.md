# RIWAY proposal implementation handoff

30 November 2026, Asia/Shanghai. This handoff covers BeyondAI proposal BAI-RWY-2026-001 and its five optional enhancements. The baseline was GitHub `main` at `6f3527023c767db1352e126eed3e1a240b351103`. The branch is `feat/riway-proposal-gaps-20261130`. Review [draft PR #60](https://github.com/baisylvester/riway/pull/60) and the [100-row proposal matrix](PROPOSAL-MATRIX.md).

The 10% handoff threshold was 14:05:58 and the five-hour limit ended at 14:35:58. Consecutive tool-clock readings moved from 11:23 to 15:24. The handoff was started when the later reading was observed.

## Implementation and evidence

| Area | Available for review |
| --- | --- |
| Regional website and checkout | Candidate Filipino, Malay and Simplified Chinese transaction copy. Eight observed legacy routes are gated by a release approval reference. |
| Privacy | Staff can apply and release a verified customer's market-specific optional-reminder restriction. The sender checks queued jobs again and the subject's export includes their restriction history. |
| Billing and returns | Finance staff can attach issued receipt, invoice and credit note PDFs to the exact settled order or refund. Order owners download them from private routes. |
| Membership and compensation | A scoped reviewer can match a settled refund to independently verified RIWAY adjustment evidence. An earlier partial adjustment holds a later automated full reversal for final reconciliation. RIWAY administers membership, placement, commissions and payouts. |
| Replenishment | Stripe test-only mandate setup, amount cap, inventory reservation, sponsor continuity, off-session settlement, duplicate protection and customer-visible failure recovery. An optional sandbox failure notice can be queued. |
| Paid events | Staff approve capacity and synthetic ticket terms. Stripe test Checkout holds capacity, canonical reconciliation grants registration, and staff can reconcile a verified full test refund. Ticket confirmation and refund notices use the existing outbox. |
| Courier | Ninja Van Singapore sandbox adapter for booking, signed tracking events, cancellation and private waybills. It uses approved synthetic fixture contact details and cannot change ordinary order fulfilment. Regional contracted rate data is still required. |
| Magazine | Authorized staff approve market-specific HTTPS links to the shop or published products. Withdrawn and unavailable destinations fall back to that market's shop. |
| Staging and operations | Isolated staging configuration and artifact checks, market-scoped queue and heartbeat monitoring, opt-in worker incident emails, and an encrypted PostgreSQL backup and restore rehearsal. |

The first GitHub checkpoint has the same source tree as local commit `30d0510e8872d09dd00d67ce3d13a7b2d7c88416`. Its remote commit is `0baa905e85b9ea0d5ecf4dea8ff79e462fccacd3`, and GitHub Actions [run 225](https://github.com/baisylvester/riway/actions/runs/46345664566) succeeded.

The final matrix records 34 implemented, 2 sandbox-verified, 56 partial and 8 blocked requirements. The completed application checks and external acceptance are described per row.

The latest local checks recorded 730 unit tests in 86 files and a PostgreSQL run with 58 migrations and 34 rollback suites. The restore rehearsal rejected an altered archive and verified restored rows, RLS and grants. Eight concurrent paid ticket attempts produced two holds, six refusals and zero unpaid registrations. The fresh desktop/mobile browser run passed 46 cases. Two more viewport cases passed for Magazine publication, routing and withdrawal. Four manual browser cases passed for guest sign-in, sponsor and compensation isolation, automatic renewal outcomes, and paid ticket holds and refunds. A separate courier rerun verified booking, the readiness gate, private PDF access and buyer tracking.

## Reproduce in the disposable sandbox

Use Node 22–24. Run `npm ci`, `npm run typecheck`, `npm test` and `npm run test:postgres` from this checkout. See [manual sandbox instructions](MANUAL-SANDBOX.md) and [operational rehearsal instructions](OPERATIONS-ACCEPTANCE.md).

Use `npm run sandbox:manual` for loopback testing at `http://127.0.0.1:4682/fixture/manual`. It uses disposable PGlite data with production application authorization and SQL functions, synthetic identities, and simulated provider facts. Run the manual browser suite with `RIWAY_MANUAL_SANDBOX=1`, `RIWAY_DISPOSABLE_BROWSER=1`, `PLAYWRIGHT_EXTERNAL_SERVER=1` and `PLAYWRIGHT_PORT=4174`. Run the desktop/mobile workflow suite on a fresh fixture without `--manual` so the preapproved manual refund policy does not affect its independent setup.

The product environment and hosted production database received no migrations or provider configuration. Keep commerce and provider flags off outside approved test environments. Continue reconciliation with the original sandbox credentials for dispatched payments after closing new checkout. For a staging rollback, use a previously verified isolated artifact and preserve additive schema and audit history.

## Outstanding work and required inputs

- RIWAY member lookup, subject linking, sponsor placement, automatic enrolment/revocation, SSO, compensation delivery and refund-adjustment acknowledgements need the private RIWAY contracts and authorized test identities.
- Selected PH, SG and MY payment channels need merchant configuration and transaction evidence. Statutory tax calculations, invoice/receipt/credit note issuance, commercial recurring payment terms and dunning, and paid event cancellation, transfer and refund authority still need market approvals and hosted validation.
- Ninja Van requires an authorized test shipper account and waybill access. The three markets need approved courier rates, zone/surcharge rules, delivery acceptance, and service-centre records. The vendor's published Tariff API covers Indonesia. [Ninja Van API documentation](https://api-docs.ninjavan.co/)
- CRM and SMS/messaging contracts, templates, sender DNS and inbox acceptance remain open. Magazine links need to be installed and verified in the actual iOS/Android app. The assistant needs the approved corpus, authorized provider and processor settings, and voice/device acceptance.
- Corporate and product copy, asset rights, professional translations, complete regional redirects, retention and erasure rules, provider session revocation and privacy agreements still need RIWAY review.
- Hosted isolated staging, external uptime/error alerts, protected daily backups and hosted restore, real-device accessibility and performance, load and independent security testing, ten-business-day UAT, role training, operating owners and written launch approval remain open.

See [external dependencies](EXTERNAL-DEPENDENCIES.md) for the accountable functions and specific acceptance inputs. RIWAY's official site still publishes its online-sale restriction. Any commercial state change needs RIWAY's written decision. [RIWAY official site](https://www.riway.com/)

## RIWAY integration follow-up

Existing-member verification now has its own customer request and market reviewer screens. A reviewer must validate the owner's short-lived code and compare the RIWAY identity and sponsor. Conflicting website introductions and member bindings surface for reconciliation. Verification evidence carries no commercial entitlement.

The acknowledgement workspace accepts independently verified RIWAY acceptance after an attempted delivery. It matches the stable reference, currency and frozen total, refuses an active lease or held event, and audits the result once. Provider-driven lookup, enrolment, volume delivery and SSO still require the private RIWAY interface and authorized sandbox credentials.

PostgreSQL passed 59 migrations and 35 rollback suites. The existing 730 unit tests passed. The disposable browser checks verified membership ownership and sponsor mismatch, compensation acknowledgement recovery and the existing order scenarios. See [integration notes](INTEGRATIONS.md) and the [manual sandbox](MANUAL-SANDBOX.md).
