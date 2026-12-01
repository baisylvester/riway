import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  openSync,
  closeSync,
  writeFileSync,
  copyFileSync,
  writeSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import {
  archiveDigest,
  createBackup,
  restoreBackup,
} from "./database-backups.mjs";

// Creates a fresh loopback-only cluster, or uses an explicitly disposable CI service.
const external = !!process.env.RIWAY_TEST_PG_PORT;
if (external && process.env.RIWAY_TEST_DISPOSABLE !== "1")
  throw new Error(
    "Existing PostgreSQL targets require RIWAY_TEST_DISPOSABLE=1.",
  );
const bin =
  process.env.RIWAY_POSTGRES_BIN ||
  (process.platform === "win32"
    ? "C:/Program Files/PostgreSQL/18/bin"
    : "/usr/bin");
const suffix = process.platform === "win32" ? ".exe" : "";
const binary = (name) => join(bin, name + suffix);
mkdirSync(".cache", { recursive: true });
const data = external ? null : mkdtempSync(resolve(".cache/rollout-pg-"));
const listener = createServer();
let port = Number(process.env.RIWAY_TEST_PG_PORT || 0);
if (external && (!Number.isInteger(port) || port < 1 || port > 65535))
  throw new Error("Invalid disposable PostgreSQL port");
if (!external) {
  await new Promise((resolve, reject) =>
    listener.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
}
const args = [
  "-X",
  "-h",
  "127.0.0.1",
  "-p",
  String(port),
  "-U",
  "riway_test",
  "-d",
  "postgres",
  "-v",
  "ON_ERROR_STOP=1",
  "-A",
  "-t",
];
const sql = (text) =>
  execFileSync(binary("psql"), args, {
    input: text,
    encoding: "utf8",
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
const admin = "50000000-0000-4000-8000-000000000001";
const tenant = "50000000-0000-4000-8000-000000000002";
const location = "50000000-0000-4000-8000-000000000003";
const item = "50000000-0000-4000-8000-000000000004";
const product = "50000000-0000-4000-8000-000000000005";
const asUser = `select set_config('request.jwt.claims','{"sub":"${admin}","role":"authenticated","aal":"aal2"}',false); set role authenticated;`;
function parallelSql(text) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary("psql"), args, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "",
      error = "";
    child.stdout.on("data", (b) => (output += b));
    child.stderr.on("data", (b) => (error += b));
    child.on("error", reject);
    // `exit` can fire before stderr pipes drain, hiding the expected SQL error.
    child.on("close", (code) => resolve({ code, output, error }));
    child.stdin.end(text);
  });
}
let started = false;
let ownedServer;
try {
  if (!external) {
    execFileSync(
      binary("initdb"),
      [
        "-D",
        data,
        "-U",
        "riway_test",
        "-A",
        "trust",
        "--no-locale",
        "-E",
        "UTF8",
        "--no-sync",
      ],
      { stdio: "pipe", windowsHide: true },
    );
    // Own the server directly: pg_ctl can inherit Windows output handles and
    // keep an execFileSync caller waiting even after startup succeeds.
    const log = openSync(join(data, "server.log"), "a");
    try {
      ownedServer = spawn(
        binary("postgres"),
        ["-D", data, "-h", "127.0.0.1", "-p", String(port)],
        { stdio: ["ignore", log, log], windowsHide: true },
      );
    } finally {
      closeSync(log);
    }
    started = true;
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (ownedServer.exitCode !== null)
        throw new Error(
          "Disposable PostgreSQL exited during startup. See server.log.",
        );
      try {
        sql("select 1;");
        ready = true;
        break;
      } catch {
        /* bounded readiness probe */
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error("Disposable PostgreSQL startup timed out.");
  }
  sql(readFileSync("tests/security/local-bootstrap.sql", "utf8"));
  const migrations = readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const baseline = "20261124150000_content_scheduling_and_public_media.sql";
  const readMigration = (file) =>
    readFileSync(join("supabase/migrations", file), "utf8");
  assert.ok(migrations.includes(baseline), "Missing launch upgrade baseline");
  const upgrade = migrations.filter((file) => file > baseline);
  for (const file of migrations.filter((file) => file <= baseline))
    sql(readMigration(file));
  // Rehearse the observed hosted upgrade with synthetic orders already present.
  // Roll back the exercise before loading the ordinary suites' database.
  sql(
    [
      "begin;",
      readFileSync("tests/security/launch_upgrade_seed.sql", "utf8"),
      ...upgrade.map(readMigration),
      readFileSync("tests/security/launch_upgrade_check.sql", "utf8"),
      "rollback;",
    ].join("\n"),
  );
  for (const file of upgrade) sql(readMigration(file));
  const securitySuites = [
    "rls.sql",
    "consultations_library.sql",
    "story_event_assistant_privacy.sql",
    "test_event_tickets.sql",
    "reorder_reminders.sql",
    "replenishment.sql",
    "checkout_collection.sql",
    "test_checkout_tax_courier.sql",
    "bonus_campaigns.sql",
    "returns_refunds.sql",
    "locale_content.sql",
    "magazine_links.sql",
    "messaging_delivery.sql",
    "support_crm_handoffs.sql",
    "checkout.sql",
    "operations.sql",
    "operations_monitoring.sql",
    "tenant_inventory.sql",
    "customer_workflows.sql",
    "stripe.sql",
    "commerce_drafts.sql",
    "commerce_checkout.sql",
    "membership.sql",
    "riway_member_claims.sql",
    "fulfilment.sql",
    "reports.sql",
    "cancellation.sql",
    "recommendations.sql",
    "scheduled_reports.sql",
    "xendit.sql",
    "order_confirmation.sql",
    "compensation.sql",
    "distributor_dashboard.sql",
    "content_integration.sql",
    "email_second_factor.sql",
    "distributor_photo_independent_review.sql",
    "privacy_requests.sql",
    "content_scheduling_media.sql",
  ];
  for (const file of securitySuites)
    sql(readFileSync(join("tests/security", file), "utf8"));
  sql(`insert into auth.users(id,email) values('${admin}','concurrency@example.invalid');
 insert into private.platform_admins values('${admin}');
 insert into public.tenants(id,name) values('${tenant}','Disposable concurrency store');
 insert into public.tenant_memberships(tenant_id,user_id,role) values('${tenant}','${admin}','owner');
 insert into public.products(id,slug,name,category,status) values('${product}','concurrency-product','Concurrency product','Nutrition','published');
 insert into public.tenant_products(id,tenant_id,product_id,sku) values('${item}','${tenant}','${product}','CONCURRENCY');
 insert into public.tenant_locations(id,tenant_id,name,market) values('${location}','${tenant}','Test location','PH');
 ${asUser} select public.mutate_tenant_stock('${tenant}','${location}','${item}','receive',5,'Test stock receipt','${randomUUID()}');`);
  sql(
    `insert into public.staff_roles(user_id,market,role) values('${admin}','PH','admin');`,
  );
  const draftDefinition = JSON.stringify({
    components: [{ productId: product, quantity: 2 }],
    retailMinor: null,
    memberMinor: null,
  });
  const draftId = sql(
    `${asUser} select public.save_commerce_draft(null,'package','PH','Concurrent package','draft','${draftDefinition}'::jsonb,0)->>'id';`,
  )
    .split("\n")
    .at(-1);
  assert.match(draftId, /^[0-9a-f-]{36}$/);
  const draftRaces = await Promise.all(
    ["First edit", "Second edit"].map((name) =>
      parallelSql(
        `${asUser} select public.save_commerce_draft('${draftId}','package','PH','${name}','review','${draftDefinition}'::jsonb,1);`,
      ),
    ),
  );
  assert.equal(
    draftRaces.filter((result) => result.code === 0).length,
    1,
    "Exactly one competing draft edit succeeds",
  );
  assert.equal(
    draftRaces.filter(
      (result) =>
        result.code !== 0 && result.error.includes("Commerce draft changed"),
    ).length,
    1,
  );
  assert.equal(
    sql(`select revision from private.commerce_drafts where id='${draftId}';`),
    "2",
  );
  const reserve = (key) =>
    `${asUser} select public.mutate_tenant_stock('${tenant}','${location}','${item}','reserve',1,'Concurrent reservation','${key}');`;
  const races = await Promise.all(
    Array.from({ length: 10 }, () => parallelSql(reserve(randomUUID()))),
  );
  assert.equal(
    races.filter((r) => r.code === 0).length,
    5,
    "Exactly five of ten competing reservations must succeed",
  );
  assert(
    races
      .filter((r) => r.code !== 0)
      .every((r) => r.error.includes("check constraint")),
    "Rejected reservations must fail on stock constraints",
  );
  const shared = randomUUID();
  const receipts = await Promise.all(
    Array.from({ length: 10 }, () =>
      parallelSql(
        `${asUser} select public.mutate_tenant_stock('${tenant}','${location}','${item}','receive',1,'Duplicate receipt','${shared}');`,
      ),
    ),
  );
  assert(
    receipts.every((r) => r.code === 0),
    "All identical replays should succeed",
  );
  const state = JSON.parse(
    sql(
      `select jsonb_build_object('onHand',on_hand,'reserved',reserved,'version',version) from public.tenant_stock where tenant_id='${tenant}';`,
    ),
  );
  assert.deepEqual(state, { onHand: 6, reserved: 5, version: 7 });
  assert.equal(
    sql(
      `select count(*) from public.tenant_stock_ledger where tenant_id='${tenant}' and idempotency_key='${shared}';`,
    ),
    "1",
  );
  const customer = randomUUID(),
    sponsor = randomUUID();
  sql(`insert into auth.users(id,email) values('${customer}','stripe-concurrency@example.invalid'),('${sponsor}','stripe-sponsor@example.invalid');
   insert into public.distributor_profiles(user_id,external_member_id,code,display_name,active,verified_at,market) values('${sponsor}','${sponsor}','QA-${sponsor}','Stripe concurrency fixture',true,now(),'PH');
   insert into public.sponsor_attributions(user_id,distributor_id) values('${customer}','${sponsor}');
   insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference) values('${product}','PH','PHP',10000,true,'DISPOSABLE-QA');
   insert into public.inventory(product_id,market,on_hand) values('${product}','PH',10);
   update public.markets set online_sales_approved=true,payments_ready=true,policy_reference='DISPOSABLE-QA' where code='PH';`);
  const paymentOrder =
    sql(`select set_config('request.jwt.claims','{"sub":"${customer}","role":"authenticated","aal":"aal1"}',false);
   set role authenticated;
   select public.create_order('PH','[{"productId":"${product}","quantity":1}]','{"full_name":"Public fixture","phone":"0000000000","line1":"Disposable fixture address","city":"Manila","postal_code":"1000","country":"PH"}','${randomUUID()}','2026-11-draft');`)
      .split("\n")
      .at(-1);
  assert.match(paymentOrder, /^[0-9a-f-]{36}$/);
  const snapshot = JSON.parse(
    sql(
      `select public.prepare_stripe_checkout('${paymentOrder}','${customer}',false,'https://example.invalid');`,
    ),
  );
  const paymentEvent = `evt_${randomUUID()}`;
  const paymentRaces = await Promise.all(
    Array.from({ length: 10 }, () =>
      parallelSql(
        `set role service_role; select public.apply_stripe_checkout_event('${paymentEvent}','${snapshot.id}','${paymentOrder}','cs_test_concurrency',false,10000,'php','complete','paid','pi_concurrency');`,
      ),
    ),
  );
  assert(
    paymentRaces.every((r) => r.code === 0),
    "Concurrent Stripe replays must all be acknowledged",
  );
  assert.equal(
    paymentRaces.filter((r) => r.output.trim().endsWith("paid")).length,
    1,
    "Exactly one event applies stock/payment transitions",
  );
  assert.equal(
    paymentRaces.filter((r) => r.output.trim().endsWith("duplicate")).length,
    9,
  );
  const paymentStock = JSON.parse(
    sql(
      `select jsonb_build_object('onHand',on_hand,'reserved',reserved) from public.inventory where product_id='${product}' and market='PH';`,
    ),
  );
  assert.deepEqual(paymentStock, { onHand: 9, reserved: 0 });
  assert.equal(
    sql(
      `select count(*) from public.inventory_movements where product_id='${product}' and reason='Stripe paid order ${paymentOrder}';`,
    ),
    "1",
  );
  const voucherCode = `RACE-${randomUUID().replaceAll("-", "").toUpperCase()}`;
  const promotionDefinition = JSON.stringify({
    productIds: [product],
    discountType: "fixed",
    discountValue: 1,
    minimumSubtotalMinor: 0,
    maximumDiscountMinor: null,
    voucherCode,
    startsAt: new Date(Date.now() - 3600000).toISOString(),
    endsAt: new Date(Date.now() + 3600000).toISOString(),
    audience: "all",
    usageLimit: 1,
  });
  const voucherDraft = sql(
    `${asUser} select public.save_commerce_draft(null,'promotion','PH','Disposable capacity race','review','${promotionDefinition}'::jsonb,0)->>'id';`,
  )
    .split("\n")
    .at(-1);
  const voucherOffer = sql(
    `${asUser} select public.approve_commerce_draft('${voucherDraft}',1,null,'DISPOSABLE-QA-CAPACITY')->>'id';`,
  )
    .split("\n")
    .at(-1);
  const otherCustomer = randomUUID();
  sql(
    `insert into auth.users(id,email) values('${otherCustomer}','voucher-concurrency@example.invalid'); insert into public.sponsor_attributions(user_id,distributor_id) values('${otherCustomer}','${sponsor}');`,
  );
  const voucherOrder = (uid) =>
    `select set_config('request.jwt.claims','{"sub":"${uid}","role":"authenticated","aal":"aal1"}',false); set role authenticated; select public.create_commerce_order('PH','[{"productId":"${product}","quantity":1}]','{"full_name":"Public fixture","phone":"0000000000","line1":"Disposable fixture address","city":"Manila","postal_code":"1000","country":"PH"}','${randomUUID()}','2026-11-draft','${voucherCode}',null);`;
  const voucherRaces = await Promise.all(
    [customer, otherCustomer].map((uid) => parallelSql(voucherOrder(uid))),
  );
  assert.equal(
    voucherRaces.filter((result) => result.code === 0).length,
    1,
    "Exactly one order can reserve the last voucher redemption",
  );
  assert.equal(
    voucherRaces.filter(
      (result) =>
        result.code !== 0 &&
        result.error.includes("Voucher usage limit reached"),
    ).length,
    1,
    "The competing order must fail on voucher capacity",
  );
  assert.equal(
    sql(
      `select count(*) from private.commerce_redemptions where offer_id='${voucherOffer}' and state='reserved';`,
    ),
    "1",
  );
  assert.equal(
    sql(
      `select reserved from public.inventory where product_id='${product}' and market='PH';`,
    ),
    "1",
    "Rejected voucher order must not leave reserved stock",
  );
  sql(
    `update public.inventory_reservations set expires_at=now()-interval '1 minute' where order_id in (select order_id from private.commerce_redemptions where offer_id='${voucherOffer}'); set role service_role; select public.release_expired_reservations();`,
  );
  assert.equal(
    sql(
      `select count(*) from private.commerce_redemptions where offer_id='${voucherOffer}' and state='reserved';`,
    ),
    "0",
    "No-attempt expiry must release voucher capacity",
  );
  const capacityRetry = await parallelSql(voucherOrder(otherCustomer));
  assert.equal(capacityRetry.code, 0, "Released capacity must be reusable");
  sql(
    `update public.inventory_reservations set expires_at=now()-interval '1 minute' where order_id in (select order_id from private.commerce_redemptions where offer_id='${voucherOffer}'); set role service_role; select public.release_expired_reservations();`,
  );
  const raceOrder = sql(
    `select set_config('request.jwt.claims','{"sub":"${customer}","role":"authenticated","aal":"aal1"}',false); set role authenticated; select public.create_order('PH','[{"productId":"${product}","quantity":1}]','{"full_name":"Public fixture","phone":"0000000000","line1":"Disposable fixture address","city":"Manila","postal_code":"1000","country":"PH"}','${randomUUID()}','2026-11-draft');`,
  )
    .split("\n")
    .at(-1);
  sql(
    `update public.inventory_reservations set expires_at=clock_timestamp()+interval '250 milliseconds' where order_id='${raceOrder}';`,
  );
  const expiryRace = await Promise.all([
    parallelSql(
      `begin; select id from public.orders where id='${raceOrder}' for update; select pg_sleep(0.4); set local role service_role; select public.prepare_stripe_checkout('${raceOrder}','${customer}',false,'https://example.invalid'); commit;`,
    ),
    parallelSql(
      "select pg_sleep(0.3); set role service_role; select public.release_expired_reservations();",
    ),
  ]);
  assert.equal(
    expiryRace[1].code,
    0,
    "Expiry cleanup must tolerate concurrent preparation",
  );
  if (expiryRace[0].code !== 0)
    assert.match(expiryRace[0].error, /Order is closed|Reservation expired/);
  // Drain an orphan skipped during the concurrent transaction; a committed
  // Stripe attempt must remain protected after its original local expiry.
  sql("set role service_role; select public.release_expired_reservations();");
  const expiryState = JSON.parse(
    sql(
      `select jsonb_build_object('status',o.status,'reserved',(select count(*) from public.inventory_reservations where order_id=o.id),'attempt',(select id from private.stripe_checkouts where order_id=o.id)) from public.orders o where o.id='${raceOrder}';`,
    ),
  );
  if (expiryState.attempt) {
    assert.equal(expiryState.status, "awaiting_payment");
    assert.equal(expiryState.reserved, 1);
    sql(
      `set role service_role; select public.apply_stripe_checkout_event('evt_expiry_race_${randomUUID()}','${expiryState.attempt}','${raceOrder}','cs_test_expiry_race',false,10000,'php','expired','unpaid',null);`,
    );
  } else {
    assert.equal(expiryState.status, "cancelled");
    assert.equal(expiryState.reserved, 0);
  }
  assert.equal(
    sql(
      `select reserved from public.inventory where product_id='${product}' and market='PH';`,
    ),
    "0",
  );
  // Different qualifying packages have different physical stock rows. This
  // forces the membership user lock, rather than a shared stock lock, to
  // serialize the two canonical payment settlements.
  const memberCustomer = randomUUID();
  sql(`insert into auth.users(id,email) values('${memberCustomer}','membership-race@example.invalid');
    insert into public.sponsor_attributions(user_id,distributor_id) values('${memberCustomer}','${sponsor}');`);
  const memberIdentity = `select set_config('request.jwt.claims','{"sub":"${memberCustomer}","role":"authenticated","aal":"aal1"}',false); set role authenticated;`;
  const memberFixtures = [];
  for (let index = 0; index < 2; index++) {
    const physical = randomUUID(),
      packageSku = randomUUID();
    sql(`insert into public.products(id,slug,name,category,status) values
      ('${physical}','membership-physical-${index}','Disposable membership physical ${index}','Nutrition','published'),
      ('${packageSku}','membership-package-${index}','Disposable membership package ${index}','Packages','published');
      insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference,max_quantity)
      values('${physical}','PH','PHP',6000,true,'DISPOSABLE-MEMBERSHIP-ONLY',24);
      insert into public.inventory(product_id,market,on_hand) values('${physical}','PH',10);`);
    const definition = JSON.stringify({
      components: [{ productId: physical, quantity: 1 }],
      retailMinor: 5000,
      memberMinor: 4000,
    });
    const draft = sql(
      `${asUser} select public.save_commerce_draft(null,'package','PH','Disposable membership package ${index}','review','${definition}'::jsonb,0)->>'id';`,
    )
      .split("\n")
      .at(-1);
    const offerId = sql(
      `${asUser} select public.approve_commerce_draft('${draft}',1,'${packageSku}','DISPOSABLE-MEMBERSHIP-PACKAGE')->>'id';`,
    )
      .split("\n")
      .at(-1);
    assert.match(offerId, /^[0-9a-f-]{36}$/);
    sql(
      `update public.product_offers set regulatory_approved=true,approval_reference='DISPOSABLE-MEMBERSHIP-ONLY' where product_id='${packageSku}' and market='PH';`,
    );
    const rule = JSON.parse(
      sql(
        `${asUser} select public.approve_membership_rule('${offerId}','SAMPLE_RACE','Sample concurrency tier',1,'SAMPLE-TERMS-1','Sample terms for disposable membership concurrency testing only.','SAMPLE-CODE-1','Sample conduct for disposable membership concurrency testing only.','DISPOSABLE-MEMBERSHIP-RULE');`,
      )
        .split("\n")
        .at(-1),
    );
    const selection = JSON.stringify([{ productId: packageSku, quantity: 1 }]);
    const quote = JSON.parse(
      sql(
        `${memberIdentity} select public.quote_commerce_checkout('PH','${selection}'::jsonb,null);`,
      )
        .split("\n")
        .at(-1),
    );
    assert.equal(quote.membership.ruleId, rule.id);
    const consent = JSON.stringify({
      ruleId: rule.id,
      termsVersion: "SAMPLE-TERMS-1",
      codeVersion: "SAMPLE-CODE-1",
      accepted: true,
    });
    const order = sql(
      `${memberIdentity} select public.create_membership_commerce_order('PH','${selection}'::jsonb,'{"full_name":"Disposable member","phone":"0000000000","line1":"Disposable fixture address","city":"Manila","postal_code":"1000","country":"PH"}'::jsonb,'${randomUUID()}','2026-11-draft',null,'${quote.quoteHash}','${consent}'::jsonb);`,
    )
      .split("\n")
      .at(-1);
    assert.match(order, /^[0-9a-f-]{36}$/);
    const attempt = JSON.parse(
      sql(
        `set role service_role; select public.prepare_stripe_checkout('${order}','${memberCustomer}',false,'https://example.invalid');`,
      )
        .split("\n")
        .at(-1),
    );
    memberFixtures.push({ physical, order, attempt });
  }
  const memberPaymentRaces = await Promise.all(
    memberFixtures.map(({ order, attempt }, index) =>
      parallelSql(
        `set statement_timeout='10s'; set role service_role; select public.apply_stripe_checkout_event('evt_membership_${randomUUID()}','${attempt.id}','${order}','cs_test_membership_${index}',false,5000,'php','complete','paid','pi_membership${index}');`,
      ),
    ),
  );
  assert(
    memberPaymentRaces.every((result) => result.code === 0),
    "Both independent paid membership orders must settle without deadlock",
  );
  const memberState = JSON.parse(
    sql(`select jsonb_build_object(
    'pending',(select count(*) from private.membership_enrollments where user_id='${memberCustomer}' and status='pending_verification'),
    'notApplied',(select count(*) from private.membership_enrollments where user_id='${memberCustomer}' and status='not_applied'),
    'members',(select count(*) from public.memberships where user_id='${memberCustomer}'),
    'requests',(select count(*) from private.notification_jobs where user_id='${memberCustomer}' and kind='membership_requested'),
    'paidOrders',(select count(*) from public.orders where user_id='${memberCustomer}' and status='paid' and payment_status='paid'));`),
  );
  assert.deepEqual(memberState, {
    pending: 1,
    notApplied: 1,
    members: 0,
    requests: 1,
    paidOrders: 2,
  });
  for (const fixture of memberFixtures) {
    assert.deepEqual(
      JSON.parse(
        sql(
          `select jsonb_build_object('onHand',on_hand,'reserved',reserved) from public.inventory where product_id='${fixture.physical}' and market='PH';`,
        ),
      ),
      { onHand: 9, reserved: 0 },
    );
  }
  const memberEvidence = JSON.parse(
    sql(
      `select jsonb_build_object('id',id,'sponsor',sponsor_member_id)
    from private.membership_enrollments where user_id='${memberCustomer}' and status='pending_verification';`,
    ),
  );
  const memberEnrollment = memberEvidence.id;
  const memberSponsorEvidence = memberEvidence.sponsor.replaceAll("'", "''");
  const memberConfirmRaces = await Promise.all(
    [0, 1].map((index) =>
      parallelSql(`${asUser}
    set statement_timeout='10s'; select public.confirm_riway_membership('${memberEnrollment}','SAMPLE-RACE-${index}-${memberCustomer}','${memberSponsorEvidence}','PH','SAMPLE_RACE','DISPOSABLE-CONFIRMATION-${index}');`),
    ),
  );
  assert.equal(
    memberConfirmRaces.filter((result) => result.code === 0).length,
    1,
    "Only one conflicting external membership confirmation may succeed",
  );
  assert.equal(
    memberConfirmRaces.filter(
      (result) =>
        result.code !== 0 &&
        result.error.includes("already confirmed with different data"),
    ).length,
    1,
  );
  const memberConfirmed = JSON.parse(
    sql(
      `select jsonb_build_object('externalId',external_member_id,'reference',confirmation_reference) from private.membership_enrollments where id='${memberEnrollment}';`,
    ),
  );
  const memberConfirmReplays = await Promise.all(
    Array.from({ length: 4 }, () =>
      parallelSql(`${asUser}
    set statement_timeout='10s'; select public.confirm_riway_membership('${memberEnrollment}','${memberConfirmed.externalId}','${memberSponsorEvidence}','PH','SAMPLE_RACE','${memberConfirmed.reference}');`),
    ),
  );
  assert(
    memberConfirmReplays.every((result) => result.code === 0),
    "Identical confirmed membership retries must be acknowledged",
  );
  assert.equal(
    sql(
      `select count(*) from public.memberships where user_id='${memberCustomer}' and external_member_id='${memberConfirmed.externalId}' and status='active';`,
    ),
    "1",
  );
  assert.equal(
    sql(
      `select count(*) from private.notification_jobs where user_id='${memberCustomer}' and kind='membership_confirmed';`,
    ),
    "1",
    "Confirmation retries must not duplicate welcome notifications",
  );
  assert.equal(
    sql(
      `select count(*) from public.audit_logs where entity='membership_enrollments' and entity_id='${memberEnrollment}' and action='MEMBERSHIP_CONFIRM:PH';`,
    ),
    "1",
  );
  const privacyCustomer = randomUUID();
  sql(
    `insert into auth.users(id,email) values('${privacyCustomer}','privacy-concurrency@example.invalid');`,
  );
  const asPrivacyCustomer = `select set_config('request.jwt.claims','{"sub":"${privacyCustomer}","role":"authenticated","aal":"aal1"}',false); set role authenticated;`;
  const privacyIntakes = await Promise.all(
    Array.from({ length: 4 }, () =>
      parallelSql(
        `${asPrivacyCustomer} set statement_timeout='10s'; select public.create_privacy_request('PH','access','Please provide a copy of my account data.');`,
      ),
    ),
  );
  assert(
    privacyIntakes.every((result) => result.code === 0),
    "Identical parallel privacy intakes must be acknowledged",
  );
  assert.equal(
    sql(
      `select count(*) from private.privacy_requests where user_id='${privacyCustomer}';`,
    ),
    "1",
    "Parallel privacy intake must create one case",
  );
  const privacyCase = sql(
    `select id from private.privacy_requests where user_id='${privacyCustomer}';`,
  );
  const privacyEdits = await Promise.all(
    [0, 1].map((index) =>
      parallelSql(
        `${asPrivacyCustomer} set statement_timeout='10s'; select public.update_privacy_request('${privacyCase}',0,'message',null,'Customer message from concurrent editor ${index}');`,
      ),
    ),
  );
  assert.equal(
    privacyEdits.filter((result) => result.code === 0).length,
    1,
    "One privacy edit at a given revision may succeed",
  );
  assert.equal(
    privacyEdits.filter(
      (result) =>
        result.code !== 0 && result.error.includes("This request changed"),
    ).length,
    1,
    "Stale privacy edit must fail",
  );
  assert.equal(
    sql(
      `select count(*) from private.privacy_request_events where request_id='${privacyCase}';`,
    ),
    "2",
    "Only accepted privacy edits add events",
  );
  const consultationDistributor = randomUUID(),
    consultationUsers = Array.from({ length: 8 }, () => randomUUID());
  const consultationSlot = randomUUID(),
    consultationNext = [randomUUID(), randomUUID()],
    capacityEvent = randomUUID(),
    paidEvent = randomUUID();
  sql(`insert into auth.users(id,email,email_confirmed_at) values ${[consultationDistributor, ...consultationUsers].map((id) => `('${id}','concurrent-${id}@example.invalid',now())`).join(",")};
    insert into public.distributor_profiles(user_id,code,display_name,market,external_member_id,active,verified_at)
    values('${consultationDistributor}','Q${consultationDistributor.replaceAll("-", "")}','Concurrent distributor','PH','QA-${consultationDistributor}',true,now());
    insert into private.consultation_slots(id,distributor_id,starts_at,ends_at,timezone)values
    ('${consultationSlot}','${consultationDistributor}',now()+interval '2 days',now()+interval '2 days 1 hour','UTC'),
    ('${consultationNext[0]}','${consultationDistributor}',now()+interval '3 days',now()+interval '3 days 1 hour','UTC'),
    ('${consultationNext[1]}','${consultationDistributor}',now()+interval '4 days',now()+interval '4 days 1 hour','UTC');
    insert into public.content_entries(id,slug,kind,title,status,market,starts_at) values('${capacityEvent}','qa-capacity-${capacityEvent}','event','Concurrent event','published','PH',now()+interval '5 days');
    insert into private.event_admission_rules(event_id,capacity,approval_reference,updated_by) values('${capacityEvent}',2,'QA-CAPACITY','${admin}');`);
  const asCustomer = (id) =>
    `select set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated","aal":"aal1"}',false);set role authenticated;set statement_timeout='10s';`;
  const simultaneousBookings = await Promise.all(
    consultationUsers.map((id) =>
      parallelSql(
        `${asCustomer(id)}select public.change_consultation(null,'${consultationSlot}',0,'UTC',false);`,
      ),
    ),
  );
  assert.equal(
    simultaneousBookings.filter((r) => r.code === 0).length,
    1,
    "Exactly one simultaneous consultation may win",
  );
  assert.equal(
    simultaneousBookings.filter(
      (r) => r.code !== 0 && r.error.includes("no longer available"),
    ).length,
    7,
    "Other consultation requests must report a conflict",
  );
  const winner =
    consultationUsers[simultaneousBookings.findIndex((r) => r.code === 0)];
  const booking = sql(
    `select id from private.consultation_bookings where user_id='${winner}' and slot_id='${consultationSlot}';`,
  );
  const bookingReplays = await Promise.all(
    Array.from({ length: 4 }, () =>
      parallelSql(
        `${asCustomer(winner)}select public.change_consultation(null,'${consultationSlot}',0,'UTC',false);`,
      ),
    ),
  );
  assert.equal(
    bookingReplays.filter((r) => r.code === 0 && r.output.includes(booking))
      .length,
    4,
    "Identical consultation retries return the same booking",
  );
  const reschedules = await Promise.all(
    consultationNext.map((slot) =>
      parallelSql(
        `${asCustomer(winner)}select public.change_consultation('${booking}','${slot}',0,'UTC',false);`,
      ),
    ),
  );
  assert.equal(
    reschedules.filter((r) => r.code === 0).length,
    1,
    "One concurrent reschedule succeeds",
  );
  assert.equal(
    reschedules.filter(
      (r) => r.code !== 0 && r.error.includes("Booking changed"),
    ).length,
    1,
    "Stale reschedule is refused",
  );
  const admissions = await Promise.all(
    consultationUsers.map((id) =>
      parallelSql(
        `${asCustomer(id)}insert into public.event_registrations(user_id,event_id)values('${id}','${capacityEvent}');`,
      ),
    ),
  );
  assert.equal(
    admissions.filter((r) => r.code === 0).length,
    2,
    "Event admits exactly its capacity under concurrent registration",
  );
  assert.equal(
    admissions.filter((r) => r.code !== 0 && r.error.includes("event is full"))
      .length,
    6,
    "No event oversell under concurrency",
  );
  sql(`insert into private.test_event_ticket_runtime default values;
    insert into public.content_entries(id,slug,kind,title,status,market,starts_at)
      values('${paidEvent}','qa-paid-${paidEvent}','event','Concurrent sandbox tickets','published','PH',now()+interval '5 days');
    insert into private.event_admission_rules(event_id,capacity,approval_reference,updated_by)
      values('${paidEvent}',2,'QA-CAPACITY','${admin}');
    insert into private.test_event_ticket_policies(event_id,amount_minor,currency,terms,approval_reference,approved_by)
      values('${paidEvent}',10000,'PHP','Synthetic ticket terms for concurrent testing.','QA-TEST-TICKETS','${admin}');`);
  const ticketHolds = await Promise.all(
    consultationUsers.map((id) =>
      parallelSql(
        `set role service_role;set statement_timeout='10s';select public.prepare_test_event_ticket('${paidEvent}','${id}','PH','https://example.invalid',10000);`,
      ),
    ),
  );
  assert.equal(
    ticketHolds.filter((result) => result.code === 0).length,
    2,
    "Paid Checkout must reserve no more than two seats concurrently",
  );
  assert.equal(
    ticketHolds.filter(
      (result) =>
        result.code !== 0 && result.error.includes("All seats are reserved"),
    ).length,
    6,
    "The remaining concurrent Checkout attempts are refused",
  );
  assert.equal(
    sql(
      `select count(*) from public.event_registrations where event_id='${paidEvent}'`,
    ),
    "0",
    "No seat hold grants check-in",
  );
  // A campaign's last two gift units must not be promised to eight concurrent
  // checkouts. Old quotes fail; no order silently loses an advertised gift.
  const bonusQualifier = randomUUID(),
    bonusGift = randomUUID();
  sql(`insert into public.products(id,slug,name,category,status)values('${bonusQualifier}','qa-bonus-${bonusQualifier}','Concurrent qualifying goods','Nutrition','published'),('${bonusGift}','qa-bonus-${bonusGift}','Concurrent gift goods','Nutrition','published');
    insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference,max_quantity)values('${bonusQualifier}','PH','PHP',100,true,'QA-BONUS',24),('${bonusGift}','PH','PHP',50,true,'QA-BONUS',24);
    insert into public.inventory(product_id,market,on_hand)values('${bonusQualifier}','PH',100),('${bonusGift}','PH',100);
    insert into public.sponsor_attributions(user_id,distributor_id)values ${consultationUsers.map((id) => `('${id}','${consultationDistributor}')`).join(",")};
    update public.markets set online_sales_approved=true,payments_ready=true,policy_reference='QA-BONUS'where code='PH';
    ${asUser}select public.approve_bonus_campaign('PH',jsonb_build_object('name','Concurrent bonus campaign','qualifyingProductId','${bonusQualifier}','minimumQuantity',1,'bonusProductId','${bonusGift}','bonusQuantity',1,'maximumPerOrder',1,'maximumUnits',2,'startsAt',now()-interval '1 day','endsAt',now()+interval '1 day','allowVoucher',false,'returnTerms','Synthetic approved terms for disposable concurrency testing.','capacityAfterRefund','retain'),'QA-BONUS');`);
  const bonusItems = JSON.stringify([
    { productId: bonusQualifier, quantity: 1 },
  ]);
  const bonusAddress =
    '{"full_name":"QA Customer","phone":"0000000000","line1":"QA fixture address","city":"Manila","postal_code":"1000","country":"PH"}';
  const bonusHash = JSON.parse(
    sql(
      `${asCustomer(consultationUsers[0])}select public.quote_fulfilment_checkout('PH','${bonusItems}',null,'{"method":"delivery"}');`,
    )
      .split("\n")
      .at(-1),
  ).quoteHash;
  const bonusTerms = sql(
    "select checkout_terms_version from public.markets where code='PH';",
  );
  const bonusKeys = consultationUsers.map(() => randomUUID());
  const bonusCreate = (i) =>
    `${asCustomer(consultationUsers[i])}select public.create_fulfilment_order('PH','${bonusItems}','${bonusAddress}','${bonusKeys[i]}','${bonusTerms}',null,'${bonusHash}',null,'{"method":"delivery"}');`;
  const bonusRaces = await Promise.all(
    consultationUsers.map((_, i) => parallelSql(bonusCreate(i))),
  );
  assert.equal(
    bonusRaces.filter((r) => r.code === 0).length,
    2,
    "Exactly two campaign units allocated",
  );
  assert.equal(
    bonusRaces.filter((r) => r.code !== 0 && r.error.includes("prices changed"))
      .length,
    6,
    "Stale gift promises must be reviewed",
  );
  assert.equal(
    sql(
      `select reserved from public.inventory where product_id='${bonusGift}'and market='PH';`,
    ),
    "2",
  );
  const bonusWinner = bonusRaces.findIndex((r) => r.code === 0),
    bonusLoser = bonusRaces.findIndex((r) => r.code !== 0);
  const bonusWinningOrder = bonusRaces[bonusWinner].output
    .trim()
    .split("\n")
    .at(-1);
  const bonusReplays = await Promise.all(
    Array.from({ length: 4 }, () => parallelSql(bonusCreate(bonusWinner))),
  );
  for (const result of bonusReplays) {
    assert.equal(result.code, 0);
    assert.equal(result.output.trim().split("\n").at(-1), bonusWinningOrder);
  }
  sql(
    `${asCustomer(consultationUsers[bonusWinner])}select public.cancel_order('${bonusWinningOrder}');`,
  );
  const reusedBonus = await parallelSql(bonusCreate(bonusLoser));
  assert.equal(
    reusedBonus.code,
    0,
    "Unpaid cancellation releases campaign capacity",
  );
  assert.equal(
    sql(
      `select reserved from public.inventory where product_id='${bonusGift}'and market='PH';`,
    ),
    "2",
  );
  // Approvals and physical receipts serialize on the original paid order.
  // Provider responses are synthetic facts here; no gateway is contacted.
  const returnCase = sql(
    `${asCustomer(customer)}select public.request_order_return('${paymentOrder}','return','Disposable concurrent return request');`,
  )
    .split("\n")
    .at(-1);
  const refundPolicy = sql(
    `${asUser}select public.approve_refund_policy('PH','QA-CONCURRENT-REFUNDS','Synthetic approved policy for disposable concurrent refund verification.',true,'QA-CONCURRENCY');`,
  )
    .split("\n")
    .at(-1);
  const refundItem = sql(
    `select id from public.order_items where order_id='${paymentOrder}';`,
  );
  const approvalRaces = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      parallelSql(
        `${asUser}select public.approve_order_refund('${returnCase}','${refundPolicy}','[{"itemId":"${refundItem}","amountMinor":6000}]','QA-CONCURRENT-${i}');`,
      ),
    ),
  );
  assert.equal(
    approvalRaces.filter((r) => r.code === 0).length,
    1,
    "One approval fits the remaining payment",
  );
  assert.equal(
    approvalRaces.filter(
      (r) => r.code !== 0 && r.error.includes("remaining line amount"),
    ).length,
    7,
    "Concurrent over-refunds are refused",
  );
  const refundWinner = approvalRaces.findIndex((r) => r.code === 0);
  const refundId = approvalRaces[refundWinner].output.trim().split("\n").at(-1);
  const approvalReplays = await Promise.all(
    Array.from({ length: 4 }, () =>
      parallelSql(
        `${asUser}select public.approve_order_refund('${returnCase}','${refundPolicy}','[{"itemId":"${refundItem}","amountMinor":6000}]','QA-CONCURRENT-${refundWinner}');`,
      ),
    ),
  );
  assert(
    approvalReplays.every(
      (r) => r.code === 0 && r.output.trim().endsWith(refundId),
    ),
    "Exact financial retries return the same refund",
  );
  const refundSettlements = await Promise.all(
    Array.from({ length: 8 }, () =>
      parallelSql(
        `set role service_role;select public.apply_order_refund('${refundId}','re_concurrent','pi_concurrency',6000,'PHP','succeeded');`,
      ),
    ),
  );
  assert(
    refundSettlements.every((r) => r.code === 0),
    "Concurrent verified settlements are idempotent",
  );
  assert.equal(
    sql(`select refunded_minor from public.orders where id='${paymentOrder}';`),
    "6000",
  );
  assert.equal(
    sql(
      `select count(*) from public.audit_logs where action='REFUND_SUCCEEDED_COMPENSATION_REVIEW'and entity_id='${refundId}';`,
    ),
    "1",
  );
  const beforeReceipt = Number(
    sql(
      `select on_hand from public.inventory where product_id='${product}'and market='PH';`,
    ),
  );
  const stockReturns = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      parallelSql(
        `${asUser}select public.record_return_stock('${returnCase}','${product}',1,'restock','QA-CONCURRENT-RECEIPT-${i}');`,
      ),
    ),
  );
  assert.equal(
    stockReturns.filter((r) => r.code === 0).length,
    1,
    "Physical quantity cannot be restocked twice",
  );
  assert.equal(
    stockReturns.filter(
      (r) => r.code !== 0 && r.error.includes("Returned quantity exceeds"),
    ).length,
    7,
  );
  assert.equal(
    Number(
      sql(
        `select on_hand from public.inventory where product_id='${product}'and market='PH';`,
      ),
    ),
    beforeReceipt + 1,
  );
  const backupDirectory = mkdtempSync(resolve(".cache/restore-rehearsal-"));
  const publicKeyFile = join(backupDirectory, "fixture-public.pem");
  const privateKeyFile = join(backupDirectory, "fixture-private.pem");
  const keys = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  writeFileSync(publicKeyFile, keys.publicKey, { mode: 0o600 });
  writeFileSync(privateKeyFile, keys.privateKey, { mode: 0o600 });
  const restoreDatabase = "riway_restore_" + randomUUID().replaceAll("-", "");
  const altered = join(backupDirectory, "tampered-fixture.riwaybak");
  let archive;
  sql(`create database ${restoreDatabase};`);
  try {
    archive = await createBackup({
      outputDirectory: backupDirectory,
      series: "disposable",
      publicKeyFile,
      bin: binary("pg_dump"),
      dumpArgs: [
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-U",
        "riway_test",
        "-d",
        "postgres",
      ],
    });
    const destination = {
      archive,
      privateKeyFile,
      expectedDigest: await archiveDigest(archive),
      scratchDirectory: backupDirectory,
      database: restoreDatabase,
      port,
      user: "riway_test",
      restoreBin: binary("pg_restore"),
      psqlBin: binary("psql"),
    };
    copyFileSync(archive, altered);
    const file = openSync(altered, "r+");
    try {
      const position = statSync(altered).size - 1;
      const original = readFileSync(altered).at(-1);
      writeSync(file, Buffer.from([original ^ 1]), 0, 1, position);
    } finally {
      closeSync(file);
    }
    await assert.rejects(
      restoreBackup({ ...destination, archive: altered }),
      /recorded digest/i,
    );
    await assert.rejects(
      restoreBackup({
        ...destination,
        archive: altered,
        expectedDigest: await archiveDigest(altered),
      }),
      /authenticate|authentic/i,
    );
    assert.equal((await restoreBackup(destination)).series, "disposable");
    const orderCount = sql("select count(*) from public.orders;");
    const recovered = execFileSync(
      binary("psql"),
      [
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-U",
        "riway_test",
        "-d",
        restoreDatabase,
        "-XAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "select (select count(*) from public.orders)||':'||(select relrowsecurity::text from pg_class where oid='public.orders'::regclass)||':'||has_function_privilege('anon','public.create_privacy_request(text,text,text)','execute')::text",
      ],
      {
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();
    assert.equal(recovered, `${orderCount}:true:false`);
    await assert.rejects(restoreBackup(destination), /database must be empty/i);
  } finally {
    sql(`drop database ${restoreDatabase};`);
    for (const file of [privateKeyFile, publicKeyFile, altered, archive].filter(
      Boolean,
    )) {
      try {
        unlinkSync(file);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  console.log(
    JSON.stringify(
      {
        migrations: migrations.length,
        securitySuites: securitySuites.length,
        launchUpgradeRehearsal: {
          baseline: baseline.split("_")[0],
          migrationsApplied: upgrade.length,
          preservedPaidOrderAndPendingReservation: true,
          settledLegacyAttemptExactlyOnce: true,
        },
        encryptedBackupRestore: {
          authenticated: true,
          rejectsTampering: true,
          restoredRowsAndAccessControls: true,
        },
        parallelRefunds: {
          approvals: 8,
          accepted: 1,
          overRefundsRefused: 7,
          identicalApprovalReplays: 4,
          verifiedSettlementReplays: 8,
          refundedMinor: 6000,
          physicalReceipts: 8,
          acceptedReceipts: 1,
        },
        parallelBonusCampaign: {
          attempted: 8,
          accepted: 2,
          staleQuotesRefused: 6,
          identicalReplays: 4,
          capacityReusedAfterUnpaidCancellation: true,
        },
        parallelConsultations: {
          attempted: 8,
          accepted: 1,
          conflicts: 7,
          identicalReplays: 4,
          reschedulesAccepted: 1,
          staleReschedulesRefused: 1,
        },
        parallelEventAdmissions: {
          attempted: 8,
          accepted: 2,
          capacity: 2,
          rejected: 6,
        },
        parallelPaidTicketReservations: {
          attempted: 8,
          held: 2,
          rejected: 6,
          unpaidRegistrations: 0,
        },
        parallelPrivacyRequests: {
          attempted: 4,
          cases: 1,
          editsAccepted: 1,
          staleEditsRefused: 1,
          events: 2,
        },
        parallelMembershipPayments: memberState,
        parallelMembershipConfirmations: {
          attempted: 2,
          accepted: 1,
          conflicts: 1,
          identicalReplays: memberConfirmReplays.length,
          confirmedMemberships: 1,
          confirmationNotifications: 1,
        },
        parallelVoucherCapacity: { attempted: 2, accepted: 1, rejected: 1 },
        voucherCapacityReusableAfterExpiry: true,
        concurrentPrepareExpiry: {
          protectedAttempt: !!expiryState.attempt,
          orphanDrained: true,
        },
        parallelDraftEdits: { attempted: 2, accepted: 1, conflicts: 1 },
        parallelReservations: { attempted: 10, accepted: 5 },
        parallelIdempotentReceipts: { attempted: 10, journalEntries: 1 },
        parallelStripeEvents: {
          attempted: 10,
          applied: 1,
          duplicates: 9,
          paymentStock,
        },
        state,
        dataDirectory: data || "disposable CI service",
      },
      null,
      2,
    ),
  );
} finally {
  if (started) {
    execFileSync(binary("pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
      windowsHide: true,
      timeout: 15000,
    });
    if (ownedServer && ownedServer.exitCode === null)
      await new Promise((resolve) => ownedServer.once("close", resolve));
  }
}
