# RIWAY proposal implementation evidence

## Courier issue review · 2 December 2026

Market administrators and operations staff with MFA can find current sandbox delivery exceptions, in-progress returns and returned parcels in Orders. A staff review records the selected follow-up against the exact carrier event and removes it from the review queue. A new exception opens a new review. Manual dispatch and delivery are blocked while the current carrier update shows an issue. A later verified in-transit or delivered update allows milestone reconciliation under the existing rules. Customers can see the carrier status and open delivery support. The order timeline now preserves the full carrier tracking reference.

Contracted delivery rates, approved service centres, and hosted shipper and exception acceptance remain open.

## Messaging and connected apps · 1 December 2026

The disposable CRM rehearsal connects an ordinary support request to a market-scoped staff handoff. The queue records the initiating staff action and uses a stable event ID, bounded retries, and one acknowledged outcome. The fixture simulates the receiver. The connector projection includes identifiers and market routing data.

The disposable SMS rehearsal separates opt-in from email, queues once per consent revision and suppresses pending previews after withdrawal or an applicable privacy restriction. Reviewers simulate delivery into the buyer's sample inbox. The rehearsal does not request a phone number.

Approved Magazine links can pin the destination market. Visitors in another market confirm the switch before the site changes their preference or counts an opted-in redirect. Legacy links still resolve in the current market. Email monitoring derives a market from new support, event, enrolment and fulfilment notifications. It also backfills recent records where the source market is stable.

## First-order rehearsal · 1 December 2026

The disposable Philippine sandbox has a separate launch customer, MFA reviewer, and stocked sample product. The browser rehearsal verifies the quote, simulated settlement, staff receipt publication, owner-only download, dispatch and delivery, and the approved refund for the same order. The release also combines the signed Resend delivery status and consent-gated Magazine attribution changes with assistant checkout.

The disposable PostgreSQL upgrade starts at `20261124150000`, the last observed hosted version. It applies 32 later migrations around a synthetic paid order and a pending payment. It verifies ownership, original totals, stock reservations, the queued confirmation, and one settlement of the existing attempt before rolling back. Reconfirm the hosted ledger before applying any migrations.

## Assistant shopping and checkout · 1 December 2026

The assistant resolves explicit shopping requests against the current market catalogue. It can add an exact item and quantity to the bag, then open checkout with the current quote and the buyer's saved address when available. The customer confirms the checkout details and explicitly selects payment. Browser coverage confirmed the assistant made no payment request or order before confirmation. A second browser test with a synthetic payment control confirmed that Enter in the delivery form left payment closed and the payment button sent the request only after terms acceptance.

The production Webpack build, TypeScript check, 742 unit tests, 36 PostgreSQL suites across 63 migrations, 11 manual sandbox browser scenarios, and 12 voice browser scenarios passed locally. See [assistant sandbox instructions](MANUAL-SANDBOX.md#ai-assistant).

## Commerce and fulfillment sandbox · 1 December 2026

Market-scoped staff can publish test policies for included checkout tax. The reviewed amount stays with the order if the policy changes or is withdrawn. Staff billing uses the original tax to validate test invoices and receipts. Operations staff can also record verified sandbox carrier dispatch and delivery on the buyer's order timeline.

The production Webpack build, TypeScript check, 736 unit tests, 36 PostgreSQL suites across 62 migrations and eight browser scenarios passed locally. Browser coverage verified the checkout quote, staff billing, buyer order, private waybill and reconciled delivery with synthetic data. The [manual sandbox](MANUAL-SANDBOX.md#manual-feature-checklist) describes the workflow. The [proposal matrix](PROPOSAL-MATRIX.md) records the remaining provider and market requirements.

## AI assistant — 1 December 2026

The assistant uses approved content in the enabled site language, with an English fallback and a published reference link. The staff content studio can publish sources by language. Order status remains account-scoped. The support handoff opens with a blank message, and a voice transcript requires review before it can be used as a question.

The disposable PostgreSQL run passed 62 migrations and 35 rollback suites. The production Webpack build, typecheck, 741 unit tests and seven focused browser scenarios passed. The browser cases cover publication and localized citation navigation, medical-question handoff, WebM/MP4 browser behavior, and withdrawal of voice consent. Real provider and device acceptance remains open. See [the local assistant sandbox](MANUAL-SANDBOX.md#ai-assistant) and [deployment and rollback settings](INTEGRATIONS.md#ai-product-assistant).

## Commerce integration — 30 November 2026

Singapore PayNow is available to approved SGD orders through a dedicated Stripe test configuration. Checkout persists the selected method before opening a provider session. Settlement checks Stripe's canonical session and succeeded PayNow intent. The buyer order and market-scoped staff payment table identify PayNow test attempts. Credit-note publication now enforces the original issuer's tax and net limits across cumulative settled refunds, including when notes refer to different original documents for the same sale.

Local checks passed 736 unit tests, the TypeScript check, a production Webpack build, 61 PostgreSQL migrations, 35 rollback suites and eight manual browser scenarios. Those scenarios use synthetic settlement evidence. Hosted PayNow QR payment, webhook and refund acceptance require an eligible Singapore Stripe test configuration. See [manual Singapore PayNow testing](MANUAL-SANDBOX.md#singapore-paynow) and [Stripe configuration](STRIPE.md#singapore-paynow-test-checkout).

## Proposal gap implementation — 30 November 2026

The current review branch is `feat/riway-proposal-gaps-20261130`, based on GitHub `main` at `6f3527023c767db1352e126eed3e1a240b351103`. The [gap assessment](PROPOSAL-GAPS.md) records the baseline, new implementation and outstanding approvals. This increment adds candidate transaction translations, approval-gated legacy redirects, privacy reminder restrictions, private billing documents, RIWAY refund evidence, Stripe sandbox renewals and event tickets, staging separation, market-scoped monitoring and encrypted backup and restore.

On the disposable test environment, 726 unit tests and the production Webpack build passed with Node 24.22.3. A fresh PostgreSQL run passed 55 migrations and 33 rollback suites. Eight parallel paid ticket requests held two seats, refused six and created zero unpaid registrations. The four manual browser scenarios passed, including renewal success/decline and ticket seat holds/payment/refund. The encrypted restore rejected a changed archive and verified restored rows and access controls.

The [handoff](handoff.md) records the additional Ninja Van sandbox adapter, approved Magazine links and opt-in worker incident emails. The latest unit suite passed 730 tests in 86 files. PostgreSQL verified 58 migrations and 34 suites, including carrier tracking and incident deduplication. A fresh desktop/mobile browser run passed 46 cases, and two separate Magazine cases passed. See [external dependencies](EXTERNAL-DEPENDENCIES.md) for hosted RIWAY, Stripe, courier, email and release acceptance.

## Previous handover — 26 November 2026

This candidate adds working customer, distributor and staff workflows to the latest merged application. It does **not** complete proposal BAI-RWY-2026-001 or establish production readiness. See the 100-row `PROPOSAL-MATRIX.md` for every requirement and `EXTERNAL-DEPENDENCIES.md` for the remaining code and inputs. No hosted migration, provider configuration, payment activation or commercial launch was performed for this candidate.

## Baseline and preservation

- Original repository: `C:\Users\PC2\AndroidStudioProjects\PROJECTS\riway\riway_web_app`, clean `integration/features` at `4c980a7`. Existing checkout and records were preserved.
- Latest merged baseline, rechecked with GitHub: `ccd5be77b790c50f864bad825c93b252a5967f43` (PR #57). It includes the 24 November feature releases; they were not rebuilt.
- Isolated branch: `feat/riway-proposal-completion-20261125`. Local linked worktree: `C:\Users\PC2\Documents\Codex\2026-11-25\files-pasted-by-the-user-complete\work\riway`.
- Existing Next.js/React, Supabase, OpenNext/Cloudflare, Xendit/disabled Stripe and Resend architecture is retained. RIWAY remains authoritative for membership, commissions and payouts.

## Regional language increment — 26 November

Added explicit App Router locale entrypoints, market-gated candidate English/Filipino/Malay/Simplified Chinese dictionaries, functional language selection, localized links, shared navigation/catalogue/bag controls, safe auth return paths, independent published product/CMS translations and labelled English fallback. Route delegation retains original page logic and the account permission layout; API/callback/staff aliases are refused, incoming routing headers are overwritten, and original mutations invalidate localized entries. Only reviewed complete translated pages can enter hreflang/sitemaps; all new languages remain disabled by default. Full English-only account/auth/checkout/staff/brand copy still needs code and reviewed translations. See `LOCALIZATION.md`.

Desktop/mobile checks cover query/fragment preservation, canonical category values, bag persistence through language/country changes, draft suppression and English fallback, independent staff publication, header-spoof refusal, localized account server actions/navigation and SEO gates. SQL preserves MFA/publication/country constraints and independent locale records.

Production-fixture follow-up aligned the library editor/filter and database query validator with three-letter language codes such as `fil`; the additive `20261126014000_library_query_locales.sql` migration retains the original market/distributor/MFA checks. SQL assertions cover valid, malformed and cross-market queries. Browser coverage submits the actual language filter. The disposable fixture now builds and starts the production application, preventing development hot reloads from interrupting navigation; assertions select visible content because the production router can retain prior pages hidden in the DOM.

## Returns and refunds increment — 25 November

Added own-order return/refund/paid-cancellation intake, MFA market policy approval and immutable quote/order policy snapshots, bounded paid-line approvals, durable Stripe/Xendit refund adapters and verified callbacks, gated minute dispatch/reconciliation, independent physical/bonus-goods receipts, private exports, status notices and refund-adjusted reports/CSV/scheduled snapshots. Unknown outcomes remain held; Xendit never blindly repeats an uncertain POST. No commercial policy, provider acceptance or live dispatch is supplied. Official tax invoices/credit notes and RIWAY partial-volume/member adjustment delivery remain outstanding. See `REFUNDS.md` for operating and rollback details.

Eight concurrent approvals produced one accepted refund and seven excess-allocation refusals; four exact approval retries returned the same refund. Eight verified settlement replays applied the amount/audit once. Eight physical receipts credited one quantity. Desktop/mobile customer/staff request, approval, undispatched cancellation, receipt and resolution passed.

## Bonus campaign increment — 25 November

Added a working staff-approved bonus-item engine without seeding commercial campaigns. It binds immutable campaign/return terms to quotes and orders, reserves gift inventory in the existing sorted physical manifest, enforces combined SKU limits and market registration, freezes goods in customer/staff views, confirmations, exports and compensation facts, and leaves payable lines/totals unchanged. Voucher combination requires explicit campaign approval. Unpaid cancellation/expiry releases allocations; paid allocations remain consumed after refunds under the explicitly approved supported rule. Exhausted campaigns are omitted from new quotes; an earlier gift promise cannot silently turn into a non-gift order. Physical bonus returns and the refund ledger are now implemented; official credit notes and RIWAY adjustments remain outstanding.

Eight concurrent checkouts competing for two campaign units produced exactly two orders and six stale-quote refusals. Four identical retries returned the same order; cancellation released reusable capacity. Desktop/mobile staff approval and withdrawal passed, with customer controls denied.

## Implemented in this candidate

| Workflow | Behavior and boundary |
| --- | --- |
| Verified guest checkout | Supabase email link/code verifies contact without a password; orders belong to the verified canonical account. Existing emails use the same identity. Choosing a password later does not transfer orders by an unverified email match. Both checkout and payment resume reject unverified contact. SMTP and real-auth acceptance remain pending. |
| Service-centre collection | Market-scoped MFA-protected staff approval, revision control, approved address/instructions, active availability and explicit approval of no additional collection fee. Quote/order bind the chosen centre revision. Retries return the original immutable order even after withdrawal; a changed selection is refused. Customer/staff order views show frozen instructions. No centres were invented. Courier fees/tax remain separate missing workflows. |
| Consultation booking | Verified distributors offer future slots in an IANA timezone. Customers book, reschedule within the same distributor or cancel. Participants see their own records. Ordered participant locks prevent overlaps; retries are idempotent and stale revisions fail. Notification outbox includes changes and 24-hour reminders, with delivery-time cancellation/revision checks. |
| Stories and distributor library | Immutable campaign asset revisions, market/language/type filters, title/campaign search, videos/documents with accessible transcript requirements, independent MFA reviewer and approval reference. Public current-version sharing links stop showing withdrawn assets immediately. Stories may link approved same-market media; withdrawal hides linked stories. Source media and approved copy are still required. Withdrawal cannot revoke a file already downloaded or an external host's direct URL. |
| Product assistant | Approved scheduled-live market/locale CMS references only. A real OpenAI Responses adapter selects source IDs; the server returns approved passages verbatim. It sends matched public terms and public passages, not free questions or private orders. Medical requests go to support; authenticated order support checks ownership without sending order data to AI. Voice uses explicit consent, bounded WebM upload/rate limits and a real transcription adapter. Local browser speech is optional. Credentials, provider/privacy approval, corpus and real voice/model acceptance are absent; the provider remains disabled. |
| Event attendance | Atomic capacity admission; customer registration/cancellation; scoped, paginated MFA staff attendee management and check-in; revision control, audit and cancelled-confirmation suppression. This does not include paid tickets, gateway refunds or ticket finance. |
| Reorder email and preferences | Opt-in defaults false, approved product cycle/lead-time reference, deduplicated jobs and authenticated reorder links. Delivery rechecks consent revision, current purchase, timing, stock, registration and market. Bearer unsubscribe only disables the optional reminder and exposes no account data. Reorder adds items to the bag; it never places or charges an order. SMS/messaging are still missing. |
| Returns and refunds | Own-order intake, approved frozen policy, bounded line allocations, original gateway/mode/account routing, uncertain-outcome holds, verified results, no automatic restock, independent bonus-aware receipts, status notices and refund-adjusted reports. Actual merchant/channel acceptance and approved market rules remain pending; official tax/credit notes and RIWAY partial adjustments require further work. |
| Regional language support | Explicit localized page entrypoints reuse existing public/customer logic and account authorization; candidate UI dictionaries, market language controls, locale links and approved CMS/product language selection work. Native/Clerk guards and existing server actions remain. Whole-site English-only screens and professional content review remain incomplete. See `LOCALIZATION.md`. |
| Private data export | Authenticated explicit-projection JSON export of the subject's account/customer records, no arbitrary user ID parameter, audit and three-per-hour rate guard. Existing case intake/correction remains. Automated erasure/restriction, retention fulfilment and applicable session revocation remain missing. |

## Verification evidence

Checks were run against the candidate source on 26 November 2026. Local runtime is Node 26.13.0 on Windows (outside the repository's declared Node 22–24 range); Node 22 Linux CI remains required before merge/deployment.

| Check | Result and limits |
| --- | --- |
| Baseline unit suite | 639 tests in 69 files passed before changes. |
| Final unit suite | **714 tests in 82 files passed**. Includes PGlite execution of all migrations and new SQL assertions, assistant authorization/grounding, verified-contact gates, CSP separation and reorder email headers. |
| Real PostgreSQL | **42 migrations, 30 rollback security suites passed** in a fresh loopback PostgreSQL 18 cluster. CI specifies PostgreSQL 17. Eight simultaneous bookings: one accepted/seven conflicts; four identical replays; conflicting reschedules one accepted/one stale. Eight event admissions into capacity two: two accepted/six refused. Refund concurrency: eight approvals/one accepted/seven excess refusals; four exact approval retries; eight settlement replays; eight physical receipts/one credited. Existing concurrent stock/voucher/expiry/membership/privacy/payment checks also passed. No hosted data was used. |
| New desktop/mobile browser workflows | **36 cases passed** using installed Edge with Playwright desktop and mobile viewport projects against real PGlite migrations/RLS/RPCs. Covers fourteen localized URL/UI/content/account-action cases, customer returns and staff refund approval/cancellation/physical receipt/resolution, bonus approval/withdrawal and customer control isolation, booking/rescheduling/cancellation persistence, event capacity/refusal/cancellation/staff check-in, consent/export isolation, medical/order handoff and separate editor/reviewer publication with signed-out public sharing/withdrawal. Eight cases mount the actual assistant component with synthetic microphone/transport behavior to verify consent withdrawal during permission, capture and pending transcription; late results are ignored. No AI provider is contacted by these tests. Auth/REST transport is deliberately synthetic. This is not Supabase, Clerk, gateway, email or AI provider acceptance, nor physical iOS coverage. |
| Existing public browser suite | Earlier run: 29 passed, two timing failures and one skipped. Both affected spec files rerun in isolation: all six cases passed. Browser workers now bounded to two to avoid software WebGL starvation. This is not a clean full browser/device matrix or an accessibility audit. |
| TypeScript | Passed. |
| Production build | Webpack production build passed. Cloudflare packaging and deployment must pass the Node 22 Linux workflow. |
| Final HTTP integration rerun | **53 checks passed** after turn-scoped network access was granted. The local production server used the configured public Supabase connection, disabled providers and `TEST_BASE_URL=http://localhost:4173`. Next normalizes the loopback callback origin to `localhost`, so the initial run using `127.0.0.1` stopped at that origin assertion; the canonical-host rerun passed in full. These are public reads, cookie operations and unauthenticated/invalid requests, not positive hosted customer transactions or provider acceptance. No hosted fixtures were created. |
| Dependency audit | Earlier candidate `npm audit --audit-level=high`: zero vulnerabilities reported. This does not replace an independent penetration test. |

Reproduce from a fresh clone with Node 22, `npm ci`, configured public Supabase variables and providers disabled:

```text
npm run typecheck
npm test
npm run test:postgres
npm run build -- --webpack
```

For a fresh disposable positive browser run, set `RIWAY_DISPOSABLE_BROWSER=1` and start `node tests/fixtures/browser-server.mjs`. It owns ports 4682/4174 and runs a synthetic Auth/REST boundary over actual migration/RLS/RPC execution. In a second terminal set `RIWAY_DISPOSABLE_BROWSER=1`, `PLAYWRIGHT_EXTERNAL_SERVER=1`, `PLAYWRIGHT_PORT=4174`, and run `npx playwright test tests/e2e/optional-workflows.spec.ts tests/e2e/assistant-voice.spec.ts tests/e2e/localization.spec.ts --workers=1`. Install Playwright Chromium first, or set `PLAYWRIGHT_CHANNEL=msedge` for an installed Edge. Stop the fixture afterwards. Each full rerun starts a fresh fixture so export limits and test state reset. Never point fixtures or `test:postgres` at shared or real databases.

This Windows worktree shares a read-only dependency junction. For that environment only, use `node_modules/.bin/vitest.cmd run --configLoader runner --fsModuleCachePath .cache/vitest --cache=false` to keep Vite temporary/cache writes inside the workspace. Normal clones/CI use `npm test`.

## Review delivery and publication

The feature branch is published in [draft PR #58](https://github.com/baisylvester/riway/pull/58), against `main`. Turn-scoped network access and an existing authorized repository account resolved the earlier connector/CLI access limitation. No global account switch or credential-file changes were made. Node 22 Linux checks are available on the PR; require all three jobs to pass on its latest head before merging. Workflow inspection found verification/build/dry-run packaging only; publishing the branch did not request production deployment or hosted migrations. The review description is maintained in `PULL-REQUEST-DRAFT.md`.

Because the original linked worktree's Git metadata is outside the current writable workspace, a separate local review clone is used at `C:\Users\PC2\Documents\Codex\2026-11-25\files-pasted-by-the-user-complete\work\review-repo`. It contains the candidate branch/commit without altering the original checkout. The portable Git bundle is based on the exact main commit above and contains the candidate delta; import it into a repository that contains that base. No credentials or dependencies are included.

```text
git bundle verify <absolute-path-to-riway-proposal.bundle>
git fetch <absolute-path-to-riway-proposal.bundle> refs/heads/feat/riway-proposal-completion-20261125:refs/heads/feat/riway-proposal-completion-20261125
git switch feat/riway-proposal-completion-20261125
git push -u origin feat/riway-proposal-completion-20261125
```

The commands above are an optional offline bundle-import path; the branch and draft PR already exist. Run them only in a clean authorized clone; if a local branch with that name already exists, inspect its head before choosing a distinct import branch. Do not force-update a user's branch. Follow the CI/deployment gates below.

## Inspected operational state

- Hosted Supabase project `skiimthwadramxdzhgoy` is in `eu-west-1`. Staging and production still reference the same project; only the main hosted branch was visible. No fixtures were placed there.
- Latest inspected hosted migration was `20261124150000`; none of this candidate's ten migrations is applied.
- PH/SG/MY `online_sales_approved` and `payments_ready` were false. PH Xendit test master routing existed with payment activation false. Historical GCash/Maya success is not a new sandbox transaction and is not evidence for cards, banks, QR, FPX or PayNow.
- Existing local secret references contained Supabase service access and Xendit development access; Resend, Stripe and OpenAI keys were absent. No secret values are included in source or this handover.
- Available Cloudflare OAuth account returned zero DNS zones. Sender DNS/SMTP therefore could not be completed through that account. No new provider was provisioned. Connected Drive/Gmail searches found progress records but no private RIWAY integration contracts.
- Supabase organization reported FREE. Daily backups with 30-day retention and restoration were not verified. Advisors reported leaked-password protection disabled and two informational RLS-without-policy notices; investigate under the existing operations process. No independent penetration test or full WCAG audit was performed.

## Deployment procedure

1. Review the PR and its 100-row matrix. Require passing Node 22 Linux `verify`, `postgres-concurrency` and `optional-browser-workflows` checks. Download and verify the workflow artifact digest; build from the reviewed commit, never a dirty local tree. Confirm public URLs, CSP, OAuth callback allowlists and secret scope match the target.
2. Establish an **isolated existing development/staging database** before hosted rehearsal. Current staging shares production data. Record target project IDs, access owner, encrypted backup location and a successful isolated restore. If no authorized isolated resource exists, deployment rehearsal remains blocked; do not insert fixtures into the shared project or silently buy a plan.
3. Keep non-English language lists and localized SEO publication disabled until reviewed. Confirm each intended database project and read its migration ledger. Compare the full ledger with the files in the reviewed release. The last observed hosted version was `20261124150000`. The disposable rehearsal starts at that version with paid and pending synthetic orders, applies the later migrations, verifies preservation and settlement, then rolls back.
4. Take a verified backup before upgrading the isolated staging target. Review the staging dry run against the complete migration ledger and apply the pending files in order. Record the prescribed versions and checksums, then verify grants, row access, provider gates, and existing order and payment state. Repeat the ledger comparison and backup for production after isolated staging acceptance.
5. Deploy the reviewed Cloudflare artifact to isolated staging with payments, AI and email disabled. Configure correct canonical `SITE_URL`/`NEXT_PUBLIC_SITE_URL`, project URL/key and approved Auth callback URLs. Smoke-test public pages and health, signed-out redirects, real customer ownership, verified guest contact, distributor booking, independent library review, staff capacity/centres, export and unsubscribe. Run actual provider acceptance separately before enabling any channel.
6. Have authorized RIWAY staff load approved centres, products/cycles, media, legal and assistant references. Centre approval requires an explicit no-additional-fee decision; a centre requiring a collection fee is not supported by this candidate. Service-centre activation never authorizes payment or online sales.
7. Configure Resend sender/DNS and Supabase SMTP using authorized existing accounts, then prove inbox delivery, suppression/retry and account recovery. New booking/reorder/return-status jobs use the existing notification worker. Refund dispatch/polling stays off; rehearse `REFUNDS.md` with approved policies and the original test merchant before enabling it. Keep the payment/RIWAY gates unchanged. Record consent, processor/data-location approvals before any AI/voice enablement; set server-only AI flags only after acceptance.
8. Complete outstanding required code and acceptance gates, including paid tickets, official tax/credit notes and RIWAY partial-refund adjustments, subscriptions, selected courier and actual RIWAY adapters. Run the agreed UAT and obtain recorded commercial launch approval. This candidate is not a substitute for those requirements. Only then consider production promotion and a separately authorized payment activation.

## Rollback and incident handling

Before promotion, retain the previous Cloudflare deployment/version, artifact digest, reviewed commit, secret configuration versions, backup IDs, migration ledger and an identified operator. This candidate does not supply or claim a production restore rehearsal.

For an application regression, disable new AI/voice/email delivery and payment/commerce activation where relevant, stop scheduled worker dispatch if jobs are implicated, and route traffic to the last verified Cloudflare version. Verify public/auth/health and queue state. Preserve private tables and audit records; mark incident/recovery evidence. New job types can remain queued until a fixed worker is deployed. Older workers may fail on an unknown job type, so do not leave notification dispatch running blindly after an application rollback.

Database rollback is **forward repair**, reviewed and rehearsed on an isolated copy. Do not drop new tables/columns or rewrite payment/stock records to simulate a rollback. Schema wrappers change even when the application is reverted; validate legacy/new checkout, fulfilment, media publication and notification context against the retained schema. If restoration is necessary, stop writers, confirm the approved RPO/RTO, restore to a separate protected target, reconcile provider settlements/outbox after the snapshot, then switch connections under the incident owner. Never overwrite the shared live database without an approved recovery action.

## Additional hardening verified on 25 November

Withdrawing either assistant consent now stops active capture, discards a stream returned after microphone permission was withdrawn, aborts the pending website transcription request and rejects late results. A pending permission prompt cannot be cancelled through the browser API; any subsequently returned stream is stopped. Audio already received by a provider cannot be recalled by an application abort. Browser tests use synthetic microphone/transport responses and the real React component; provider flags remain disabled.

The attendance API now refuses draft, future-publication and withdrawn event details for nonparticipants. A customer can still read their own prior registration after withdrawal. SQL assertions run in both PGlite and real PostgreSQL. Successful event registration also invalidates customer/staff event views so the capacity count updates immediately. All 18 expanded browser cases, 656 unit tests, 27 real PostgreSQL suites and the production build passed after these changes.

## Remaining acceptance and handover

Missing commercial workflows and external contracts are listed explicitly in `EXTERNAL-DEPENDENCIES.md`; the remaining work is not solely configuration. Staff/distributor guidance and a training exercise plan are in `OPERATING-GUIDE.md`. No role training session, produced training video, 10-business-day UAT, 30-day launch hypercare, 99.9% observation, agreed mobile <3-second/load test, independent pentest or 30-day backup/restore certification is claimed.
