import { randomInt, randomUUID } from "node:crypto";

const path = "/fixture/manual";
const ticketEvent = "83000000-0000-4000-8000-000000000003";
const ticketEventPath = "/events/synthetic-paid-event";
const payNowConfiguration = "pmc_DisposablePayNow";
const products = {
  standard: "84000000-0000-4000-8000-000000000001",
  membership: "84000000-0000-4000-8000-000000000005",
  launch: "84000000-0000-4000-8000-000000000006",
};
const address = {
  full_name: "Synthetic buyer",
  phone: "0000000000",
  line1: "Disposable sandbox address",
  city: "Manila",
  postal_code: "1000",
  country: "PH",
};

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );

function syntheticSession(user, name, aal) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: user,
    role: "authenticated",
    aud: "authenticated",
    aal,
    iat: now,
    exp: now + 3600,
  };
  const encode = (data) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const access = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}.synthetic-fixture-signature`;
  return {
    access_token: access,
    refresh_token: "synthetic-refresh",
    expires_at: claims.exp,
    expires_in: 3600,
    token_type: "bearer",
    user: {
      id: user,
      email: `${name}@example.invalid`,
      aud: "authenticated",
      role: "authenticated",
      created_at: "2026-11-25T00:00:00Z",
      email_confirmed_at: "2026-11-25T00:00:00Z",
      app_metadata: { provider: "email" },
      user_metadata: {},
    },
  };
}

function activeIdentity(req, identities, cookie) {
  try {
    const value = req.headers.cookie
      ?.split(/;\s*/)
      .find((part) => part.startsWith(cookie + "=base64-"));
    const session = JSON.parse(
      Buffer.from(
        value?.slice(cookie.length + 8) ?? "",
        "base64url",
      ).toString(),
    );
    const claims = JSON.parse(
      Buffer.from(session.access_token.split(".")[1], "base64url").toString(),
    );
    if (claims.exp <= Date.now() / 1000) return null;
    return (
      Object.values(identities).find(
        ({ id, aal }) => id === claims.sub && aal === claims.aal,
      ) ?? null
    );
  } catch {
    return null;
  }
}

export async function createManualSandbox(
  pg,
  users,
  { appOrigin, fixtureOrigin, onlineOrigin, compensationDispatcher },
) {
  const app = onlineOrigin || appOrigin;
  const fixture = onlineOrigin || fixtureOrigin;
  const cookie = `sb-${new URL(fixture).hostname.split(".")[0]}-auth-token`;
  const secure = onlineOrigin ? "; Secure" : "";
  const links = (entries) =>
    entries
      .map(([label, route]) => `<a href="${app}${route}">${label}</a>`)
      .join(" ");
  const guest = {
    id: users.guest,
    name: "guest",
    label: "Verified guest",
    aal: "aal1",
  };
  let guestCode;
  const identities = {
    buyer: {
      id: users.manualBuyer,
      name: "manualBuyer",
      label: "First-time buyer",
      aal: "aal1",
      page: "/d/QAFIXTURE",
    },
    customer: {
      id: users.customer,
      name: "customer",
      label: "Existing customer",
      aal: "aal1",
      page: "/account",
    },
    distributor: {
      id: users.distributor,
      name: "distributor",
      label: "Verified distributor",
      aal: "aal1",
      page: "/distributor",
    },
    editor: {
      id: users.editor,
      name: "editor",
      label: "Content editor",
      aal: "aal2",
      page: "/admin/library",
    },
    reviewer: {
      id: users.reviewer,
      name: "reviewer",
      label: "PH reviewer with MFA",
      aal: "aal2",
      page: "/admin",
    },
    reviewerBasic: {
      id: users.reviewer,
      name: "reviewer",
      label: "PH reviewer without MFA",
      aal: "aal1",
      page: "/admin",
    },
    otherMarket: {
      id: users.manualSgStaff,
      name: "manualSgStaff",
      label: "SG staff with MFA",
      aal: "aal2",
      page: "/admin",
    },
    sgBuyer: {
      id: users.manualSgBuyer,
      name: "manualSgBuyer",
      label: "SG sandbox buyer",
      aal: "aal1",
      page: "/account/orders",
    },
    launchCustomer: {
      id: users.launchCustomer,
      name: "launchCustomer",
      label: "Launch test customer",
      aal: "aal1",
      page: "/account/orders",
    },
    launchReviewer: {
      id: users.launchReviewer,
      name: "launchReviewer",
      label: "Launch test reviewer with MFA",
      aal: "aal2",
      page: "/admin/orders",
    },
  };
  const isPhReviewer = (identity) =>
    identity?.aal === "aal2" &&
    [users.reviewer, users.launchReviewer].includes(identity.id);
  const {
    rows: [setup],
  } = await pg.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({
        sub: users.reviewer,
        role: "authenticated",
        aal: "aal2",
      }),
    ]);
    return tx.query(
      `select public.save_service_centre(null,0,'PH',$1::jsonb,true,'SYNTHETIC-MANUAL') as centre,
      public.approve_refund_policy('PH','synthetic-manual','Synthetic manual sandbox return policy for test purposes only.',true,'SYNTHETIC-MANUAL') as policy`,
      [
        JSON.stringify({
          name: "Synthetic Manila collection centre",
          line1: address.line1,
          city: address.city,
          postalCode: address.postal_code,
          instructions: "Synthetic instructions: show the order reference.",
          noFeeApproved: true,
        }),
      ],
    );
  });
  const buyerIds = [
    users.manualBuyer,
    users.customer,
    users.guest,
    users.launchCustomer,
  ];
  await pg.query(
    "insert into public.staff_roles(user_id,market,role) values($1,'PH','operations'),($1,'PH','compliance')",
    [users.launchReviewer],
  );
  await pg.query(
    "insert into public.sponsor_attributions(user_id,distributor_id) values($1,$2)",
    [users.launchCustomer, users.distributor],
  );
  await pg.query(
    "insert into public.products(id,slug,name,category,status) values($1,'synthetic-launch-product','Synthetic launch product','Skincare','published')",
    [products.launch],
  );
  await pg.query(
    "insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference,max_quantity) values($1,'PH','PHP',500,true,'SYNTHETIC-LAUNCH-ONLY',5)",
    [products.launch],
  );
  await pg.query(
    "insert into public.inventory(product_id,market,on_hand) values($1,'PH',20)",
    [products.launch],
  );
  await pg.exec(`
    insert into public.content_entries(slug,kind,title,body,market,locale,status,approved_at) values
      ('assistant-synthetic-label-en','page','Synthetic packaging guide','The synthetic packaging guide describes where to find the label on a test carton.','PH','en','published',now()),
      ('assistant-synthetic-label-fil','page','Gabay sa sintetikong etiketa','Makikita ang etiketa sa labas ng kahong ginagamit para sa pagsubok.','PH','fil','published',now()),
      ('assistant-synthetic-label-sg','page','Synthetic Singapore packaging guide','Singapore sandbox material for packaging.','SG','en','published',now()),
      ('assistant-synthetic-draft','page','Private packaging draft','This draft is outside the assistant corpus.','PH','en','draft',null);
  `);
  const sgSponsor = randomUUID();
  await pg.query(
    "insert into auth.users(id,email) values($1,'synthetic-sg-sponsor@example.invalid')",
    [sgSponsor],
  );
  await pg.query(
    `insert into public.distributor_profiles(user_id,external_member_id,code,display_name,market,active,verified_at)
     values($1,'QA-SG-PAYNOW','QASGPAYNOW','Synthetic Singapore sponsor','SG',true,now())`,
    [sgSponsor],
  );
  await pg.query(
    "insert into public.sponsor_attributions(user_id,distributor_id) values($1,$2)",
    [users.manualSgBuyer, sgSponsor],
  );
  await pg.query(
    `insert into public.product_offers(product_id,market,currency,retail_minor,regulatory_approved,approval_reference,max_quantity)
     values($1,'SG','SGD',500,true,'SYNTHETIC-PAYNOW',5)`,
    [products.standard],
  );
  await pg.query(
    "insert into public.inventory(product_id,market,on_hand) values($1,'SG',20)",
    [products.standard],
  );
  await pg.exec(
    "update public.markets set online_sales_approved=true,payments_ready=true,policy_reference='SYNTHETIC-PAYNOW' where code='SG'",
  );
  await pg.exec(
    "insert into private.riway_member_review_markets values('PH','SYNTHETIC-RIWAY-MEMBER-REVIEW')",
  );
  await pg.query(
    `insert into public.content_entries(id,slug,kind,title,body,market,starts_at,status)
       values($1,'synthetic-paid-event','event','Synthetic paid sandbox event',
         'This event uses a disposable ticket ledger.','PH',now()+interval '5 days','published')`,
    [ticketEvent],
  );
  await pg.exec("insert into private.test_event_ticket_runtime default values");
  await pg.exec(
    "insert into private.courier_test_markets values('PH','SYNTHETIC-COURIER-TEST')",
  );
  await pg.exec(
    "insert into private.test_checkout_tax_markets values('PH','SYNTHETIC-TAX-TEST')",
  );

  async function simulateCourier(form, identity, action) {
    const order = form.get("courierOrder");
    if (!isPhReviewer(identity) || !/^[a-f0-9-]{36}$/.test(order ?? ""))
      throw new Error("Choose a paid delivery as the PH reviewer with MFA.");
    return pg.transaction(async (tx) => {
      if (action === "book") {
        const synthetic = {
          name: "Synthetic shipment contact",
          address: { country: "PH" },
        };
        const {
          rows: [{ attempt }],
        } = await tx.query(
          "select public.prepare_courier_test_shipment($1,$2,$3) as attempt",
          [
            order,
            identity.id,
            JSON.stringify({
              service_type: "Parcel",
              service_level: "Standard",
              from: synthetic,
              to: synthetic,
              parcel_job: { is_pickup_required: false },
            }),
          ],
        );
        if (attempt.state === "submit")
          await tx.query("select public.bind_courier_test_shipment($1,$2,$3)", [
            order,
            attempt.payload.requested_tracking_number,
            `NINJA${attempt.payload.requested_tracking_number}`,
          ]);
        return `Synthetic courier shipment ${order}: ${attempt.state === "waiting" ? "waiting" : "accepted"}.`;
      }
      const {
        rows: [shipment],
      } = await tx.query(
        "select tracking_id from private.courier_test_shipments where order_id=$1",
        [order],
      );
      if (!shipment?.tracking_id)
        throw new Error("Reserve a synthetic courier shipment first.");
      if (action === "waybill") {
        const {
          rows: [{ tracking }],
        } = await tx.query(
          "select public.claim_courier_test_operation($1,'waybill') as tracking",
          [order],
        );
        if (!tracking)
          return "A signed ready status is required, and each waybill can be requested once.";
        await tx.query("select public.store_courier_test_waybill($1,$2,$3)", [
          order,
          tracking,
          Buffer.from(
            "%PDF-1.7\n% Synthetic courier label fixture\n%%EOF\n",
          ).toString("base64"),
        ]);
        return "Synthetic waybill saved. Download it from the staff order.";
      }
      const {
        rows: [{ outcome }],
      } = await tx.query(
        "select public.apply_courier_test_event($1,$2,$3,clock_timestamp()) as outcome",
        [order, shipment.tracking_id, action],
      );
      return `Synthetic courier status ${action}: ${outcome}.`;
    });
  }

  async function simulateTicket(form, identity, action) {
    if (action === "refund") {
      const ticket = form.get("ticket");
      if (
        identity?.id !== users.reviewer ||
        identity.aal !== "aal2" ||
        !/^[a-f0-9-]{36}$/.test(ticket ?? "")
      )
        throw new Error("Select a paid ticket as the PH reviewer with MFA.");
      const {
        rows: [facts],
      } = await pg.query(
        "select payment_id,amount_minor,currency from private.test_event_tickets where id=$1 and event_id=$2 and status='paid'",
        [ticket, ticketEvent],
      );
      if (!facts)
        throw new Error("A paid ticket is required for a synthetic refund.");
      await pg.query(
        "select public.apply_test_event_refund($1,$2,$3,$4,$5,$6)",
        [
          ticket,
          `re_${ticket.replaceAll("-", "")}`,
          facts.payment_id,
          facts.amount_minor,
          facts.currency,
          identity.id,
        ],
      );
      return `Synthetic ticket ${ticket}: refunded.`;
    }
    if (!identity || !buyerIds.includes(identity.id))
      throw new Error("Sign in as a sandbox buyer to use ticket controls.");
    if (action === "reserve") {
      if (form.get("ticketTerms") !== "on")
        throw new Error("Accept the synthetic ticket terms.");
      const {
        rows: [policy],
      } = await pg.query(
        "select amount_minor from private.test_event_ticket_policies where event_id=$1",
        [ticketEvent],
      );
      if (!policy)
        throw new Error(
          "Approve sandbox ticket terms in staff event attendance first.",
        );
      const {
        rows: [{ attempt }],
      } = await pg.query(
        "select public.prepare_test_event_ticket($1,$2,'PH',$3,$4) as attempt",
        [
          ticketEvent,
          identity.id,
          "https://example.invalid",
          policy.amount_minor,
        ],
      );
      return `Synthetic ticket ${attempt.id}: ${attempt.status}.`;
    }
    const {
      rows: [ticket],
    } = await pg.query(
      `select id,amount_minor,currency from private.test_event_tickets
       where event_id=$1 and user_id=$2 and status in ('pending','paid')`,
      [ticketEvent, identity.id],
    );
    if (!ticket) throw new Error("Reserve a synthetic ticket first.");
    const key = ticket.id.replaceAll("-", "");
    await pg.query("select public.dispatch_test_event_checkout($1)", [
      ticket.id,
    ]);
    const {
      rows: [{ status }],
    } = await pg.query(
      "select public.apply_test_event_checkout($1,$2,$3,$4,$5,$6) as status",
      [
        ticket.id,
        `cs_test_${key}`,
        action,
        action === "paid" ? `pi_${key}` : null,
        ticket.amount_minor,
        ticket.currency,
      ],
    );
    return `Synthetic ticket ${ticket.id}: ${status}.`;
  }

  async function makeRenewalDue(form, identity) {
    const id = form.get("schedule");
    if (
      !identity ||
      !buyerIds.includes(identity.id) ||
      !/^[a-f0-9-]{36}$/.test(id ?? "")
    )
      throw new Error("Choose one of your active sandbox schedules.");
    const result = await pg.query(
      "update private.replenishment_schedules set next_due_at=clock_timestamp(),revision=revision+1 where id=$1 and user_id=$2 and state='active' returning id",
      [id, identity.id],
    );
    if (!result.rows.length)
      throw new Error("Active sandbox schedule unavailable.");
    return "The sandbox renewal is due. Review it from Replenishment.";
  }

  async function simulateMandate(form, identity) {
    const schedule = form.get("schedule");
    if (
      !identity ||
      !buyerIds.includes(identity.id) ||
      !/^[a-f0-9-]{36}$/.test(schedule ?? "")
    )
      throw new Error("Choose one of your sandbox schedules.");
    return pg.transaction(async (tx) => {
      const {
        rows: [mandate],
      } = await tx.query(
        `select a.id from private.test_replenishment_mandates a
         join private.replenishment_schedules s on s.id=a.schedule_id
         where s.id=$1 and s.user_id=$2 and a.state in ('pending','authorized')
         order by a.consented_at desc limit 1`,
        [schedule, identity.id],
      );
      if (!mandate) return "Start test payment method setup in Replenishment.";
      const key = mandate.id.replaceAll("-", "");
      const customer = `cus_${key}`,
        session = `cs_test_${key}`;
      const {
        rows: [{ bound }],
      } = await tx.query(
        "select public.bind_test_replenishment_setup($1,$2,$3) as bound",
        [mandate.id, customer, session],
      );
      if (!bound) throw new Error("Synthetic setup could not be bound.");
      const {
        rows: [{ outcome }],
      } = await tx.query(
        "select public.apply_test_replenishment_setup($1,false,$2,$3,'authorized',$4,$5) as outcome",
        [mandate.id, customer, session, `seti_${key}`, `pm_${key}`],
      );
      return `Synthetic setup status: ${outcome}. Check Replenishment.`;
    });
  }

  async function simulateRenewalCharge(form, identity, outcome) {
    const schedule = form.get("schedule");
    if (
      !identity ||
      !buyerIds.includes(identity.id) ||
      !/^[a-f0-9-]{36}$/.test(schedule ?? "")
    )
      throw new Error("Choose one of your sandbox schedules.");
    return pg.transaction(async (tx) => {
      const owned = await tx.query(
        "select id from private.replenishment_schedules where id=$1 and user_id=$2",
        [schedule, identity.id],
      );
      if (!owned.rows.length) throw new Error("Sandbox schedule unavailable.");
      await tx.query(
        "select public.prepare_test_replenishment_charges('https://example.invalid',1,$1)",
        [schedule],
      );
      const {
        rows: [{ claimed }],
      } = await tx.query(
        "select public.claim_test_replenishment_charges(1,$1) as claimed",
        [schedule],
      );
      if (!claimed[0])
        return "No automatic test payment is ready. Check due timing, consent, and the approved limit.";
      const job = claimed[0];
      const {
        rows: [{ dispatch }],
      } = await tx.query(
        "select public.dispatch_test_replenishment_charge($1,$2,true) as dispatch",
        [job.attemptId, job.lease],
      );
      if (!dispatch)
        return "This test attempt was held. Check Replenishment and Orders.";
      const details = [
        job.attemptId,
        job.orderId,
        `evt_synthetic_${job.attemptId}`,
        dispatch.intentId || `pi_${job.attemptId.replaceAll("-", "")}`,
        dispatch.customer,
        dispatch.method,
        dispatch.amount,
        dispatch.currency,
        outcome,
        outcome === "succeeded" ? dispatch.amount : 0,
      ];
      const {
        rows: [{ result }],
      } = await tx.query(
        "select public.apply_test_replenishment_payment($1,$2,false,$3,$4,$5,$6,$7,$8,$9,$10) as result",
        details,
      );
      return `Synthetic automatic renewal ${job.orderId}: ${result}.`;
    });
  }

  async function guestAuth(req, res, pathname) {
    if (req.headers.origin !== app) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", app);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "apikey, authorization, content-type, x-client-info, x-supabase-api-version",
    );
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    if (pathname === "/auth/v1/logout") {
      res.writeHead(204).end();
      return;
    }
    let raw = "";
    for await (const chunk of req) {
      raw += chunk.toString();
      if (Buffer.byteLength(raw) > 4096) {
        res.writeHead(413).end();
        return;
      }
    }
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res
        .writeHead(400)
        .end(JSON.stringify({ message: "Invalid fixture request" }));
      return;
    }
    if (body?.email !== "guest@example.invalid") {
      res.writeHead(400).end(
        JSON.stringify({
          message: "Use guest@example.invalid in this sandbox.",
        }),
      );
      return;
    }
    if (pathname === "/auth/v1/otp") {
      if (guestCode && guestCode.expires > Date.now() + 290_000) {
        res.writeHead(429).end(
          JSON.stringify({
            message: "Wait ten seconds before requesting another sandbox code.",
          }),
        );
        return;
      }
      guestCode = {
        code: String(randomInt(0, 1_000_000)).padStart(6, "0"),
        expires: Date.now() + 300_000,
        attempts: 0,
      };
      res.end("{}");
      return;
    }
    if (guestCode && guestCode.expires > Date.now() && guestCode.attempts < 5) {
      guestCode.attempts++;
      if (body.type === "email" && body.token === guestCode.code) {
        guestCode = undefined;
        res.end(
          JSON.stringify(syntheticSession(guest.id, guest.name, guest.aal)),
        );
        return;
      }
    }
    res
      .writeHead(400)
      .end(JSON.stringify({ message: "Invalid or expired sandbox code" }));
  }

  async function createOrder(form, identity, market = "PH") {
    const singapore = market === "SG";
    const product = singapore ? "standard" : form.get("product");
    const productId = Object.hasOwn(products, product)
      ? products[product]
      : null;
    const requestKey = form.get("requestKey");
    const quantity = singapore ? 1 : Number(form.get("quantity"));
    const mode = singapore ? "delivery" : form.get("fulfilment");
    if (
      !productId ||
      !/^[0-9a-f-]{36}$/.test(requestKey ?? "") ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 5 ||
      !["delivery", "collection"].includes(mode)
    )
      throw new Error(
        "Choose an available product, fulfilment method and quantity between 1 and 5.",
      );
    const allowed = singapore ? [users.manualSgBuyer] : buyerIds;
    if (!identity || !allowed.includes(identity.id))
      throw new Error("Switch to a buyer identity before creating an order.");
    if (form.get("terms") !== "on")
      throw new Error("Accept the synthetic Terms of Sale.");
    const items = JSON.stringify([{ productId, quantity }]);
    const selection = JSON.stringify(
      mode === "collection"
        ? { method: mode, centreId: setup.centre }
        : { method: mode },
    );
    const code = form.get("voucher")?.trim().slice(0, 40) || null;
    const destination = singapore
      ? { ...address, country: "SG", city: "Singapore", postal_code: "000001" }
      : address;
    const {
      rows: [{ checkout_terms_version: terms }],
    } = await pg.query(
      "select checkout_terms_version from public.markets where code=$1",
      [market],
    );
    return pg.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({
          sub: identity.id,
          role: "authenticated",
          aal: "aal1",
        }),
      ]);
      await tx.exec("set local role authenticated");
      const {
        rows: [{ quote }],
      } = await tx.query(
        "select public.quote_fulfilment_checkout($1,$2::jsonb,$3,$4::jsonb) as quote",
        [market, items, code, selection],
      );
      const membership = quote.membership;
      const consent =
        membership && form.get("membershipConsent") === "on"
          ? JSON.stringify({
              ruleId: membership.ruleId,
              termsVersion: membership.termsVersion,
              codeVersion: membership.codeVersion,
              accepted: true,
            })
          : null;
      const {
        rows: [{ id }],
      } = await tx.query(
        "select public.create_fulfilment_order($1,$2::jsonb,$3::jsonb,$4,$5,$6,$7,$8::jsonb,$9::jsonb) as id",
        [
          market,
          items,
          JSON.stringify(destination),
          requestKey,
          terms,
          code,
          quote.quoteHash,
          consent,
          selection,
        ],
      );
      if (singapore) {
        await tx.exec("set local role service_role");
        await tx.query(
          "select public.prepare_hosted_stripe_checkout($1,$2,false,'https://example.invalid','paynow',$3)",
          [id, identity.id, payNowConfiguration],
        );
        return `Created synthetic PayNow order ${id}.`;
      }
      return `Created pending order ${id}. Open the order, cancel it as the buyer, or simulate settlement below.`;
    });
  }

  async function simulatePayNow(form, identity, phase) {
    const id = form.get("payNowOrder");
    if (
      identity?.id !== users.manualSgBuyer ||
      !/^[a-f0-9-]{36}$/.test(id ?? "")
    )
      throw new Error(
        "Sign in as the SG sandbox buyer and choose a PayNow order.",
      );
    const expired = phase === "expired";
    const paid = phase === "paid";
    const key = id.replaceAll("-", "");
    return pg.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const {
        rows: [{ attempt }],
      } = await tx.query(
        "select public.prepare_hosted_stripe_checkout($1,$2,false,'https://example.invalid','paynow') as attempt",
        [id, identity.id],
      );
      const {
        rows: [{ result }],
      } = await tx.query(
        "select public.apply_stripe_paynow_checkout_event($1,$2,$3,$4,false,$5,'sgd',$6,$7,$8,false,$9,$10) as result",
        [
          `evt_manual_paynow_${phase}_${key}`,
          attempt.id,
          id,
          attempt.sessionId ?? `cs_test_paynow_${key}`,
          attempt.amount,
          expired ? "expired" : "complete",
          paid ? "paid" : "unpaid",
          paid ? `pi_paynow${key}` : null,
          payNowConfiguration,
          paid ? "paynow" : null,
        ],
      );
      return `Simulated PayNow outcome for ${id}: ${result}.`;
    });
  }

  async function payment(form, action) {
    const id = form.get("order");
    if (!/^[a-f0-9-]{36}$/.test(id ?? ""))
      throw new Error("Select a fixture order.");
    return pg.transaction(async (tx) => {
      const {
        rows: [order],
      } = await tx.query(
        "select user_id from public.orders where id=$1 and user_id=any($2::uuid[])",
        [id, buyerIds],
      );
      if (!order) throw new Error("Order is unavailable in this sandbox.");
      const {
        rows: [{ attempt }],
      } = await tx.query(
        "select public.prepare_stripe_checkout($1,$2,false,'https://example.invalid') as attempt",
        [id, order.user_id],
      );
      const expired = action === "expire";
      const key = id.replaceAll("-", "");
      const {
        rows: [{ result }],
      } = await tx.query(
        "select public.apply_stripe_checkout_event($1,$2,$3,$4,false,$5,$6,$7,$8,$9) as result",
        [
          `evt_manual_${action}_${key}`,
          attempt.id,
          id,
          attempt.sessionId ?? `cs_test_manual_${key}`,
          attempt.amount,
          attempt.currency,
          expired ? "expired" : "complete",
          expired ? "unpaid" : "paid",
          expired ? null : `pi_manual${key}`,
        ],
      );
      return `Simulated payment outcome for ${id}: ${result}.`;
    });
  }

  async function compensation(identity, action) {
    if (!isPhReviewer(identity))
      throw new Error(
        "Use the PH reviewer with MFA for compensation simulation.",
      );
    const { deliverCompensationBatch, CompensationDeliveryError } =
      compensationDispatcher;
    return pg.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      let event;
      const rpc = async (name, args) => {
        if (name === "claim_compensation_events") {
          const {
            rows: [{ data }],
          } = await tx.query(
            "select public.claim_compensation_events($1) as data",
            [args.p_limit],
          );
          event = data[0];
          return { data, error: null };
        }
        const {
          rows: [{ data }],
        } = await tx.query(
          "select public.finish_compensation_event($1,$2,$3,$4,$5) as data",
          [
            args.p_id,
            args.p_token,
            args.p_result,
            args.p_reference,
            args.p_error,
          ],
        );
        return { data, error: null };
      };
      const result = await deliverCompensationBatch(
        rpc,
        {
          async submit({ externalReference, payload }) {
            if (action === "retry")
              throw new CompensationDeliveryError(true, "synthetic_timeout");
            if (action === "rejected")
              throw new CompensationDeliveryError(false, "synthetic_rejection");
            if (action === "pending") return { status: "pending" };
            return {
              status: "acknowledged",
              acknowledgementReference: `synthetic-ack-${externalReference}`,
              externalReference,
              market: payload.market,
              currency: payload.currency,
              totalMinor:
                action === "mismatch"
                  ? payload.totalMinor + 1
                  : payload.totalMinor,
              sponsorMemberId: payload.sponsorMemberId,
              customerMemberId: payload.customerMemberId,
            };
          },
        },
        1,
      );
      if (!event)
        return "No eligible compensation event. Check the membership and reversal holds.";
      if (result.persistenceFailures)
        throw new Error("The compensation lease could not be completed.");
      const outcome = result.acknowledged
        ? "acknowledged"
        : result.retried
          ? "retry"
          : "rejected";
      return `Simulated ${outcome} for ${event.eventType} ${event.id}. Check the outbox and staff dashboard.`;
    });
  }

  async function refund(phase) {
    return pg.transaction(async (tx) => {
      const {
        rows: [{ jobs }],
      } = await tx.query(
        "select public.claim_order_refunds('stripe',false,1) as jobs",
      );
      const job = jobs[0];
      if (!job)
        return "No eligible refund. First request one as a buyer, then approve it as PH staff.";
      const {
        rows: [{ result }],
      } = await tx.query(
        "select public.apply_order_refund($1,$2,$3,$4,$5,$6) as result",
        [
          job.id,
          job.providerRefundId ?? `re_synthetic_${job.id.replaceAll("-", "")}`,
          job.paymentId,
          job.amountMinor,
          job.currency,
          phase,
        ],
      );
      return `Simulated refund ${job.id}: ${result}.`;
    });
  }

  async function simulateEmail(identity, outcome) {
    if (!isPhReviewer(identity))
      throw new Error("Use the PH reviewer with MFA for email simulation.");
    const message = randomUUID();
    await pg.transaction(async (tx) => {
      await tx.query(
        `insert into private.notification_jobs(user_id,kind,reference,status,recipient,provider_message_id,email_delivery_mode,context)
        values($1,'support_received',$2::uuid,'sent','synthetic-inbox@example.invalid',($2::uuid)::text,'test','{"market":"PH"}')`,
        [users.customer, message],
      );
      await tx.exec("set local role service_role");
      await tx.query(
        "select public.record_resend_delivery('test',$1,$2,$3,now())",
        [message, "msg_fixture_" + message, outcome],
      );
    });
    return `Simulated test email outcome: ${outcome.replaceAll("_", " ")}.`;
  }

  async function simulateCrm(identity, outcome) {
    if (!isPhReviewer(identity))
      throw new Error("Use the PH reviewer with MFA for CRM simulation.");
    return pg.transaction(async (tx) => {
      await tx.exec("set local riway.sample_messaging_enabled='on'");
      if (outcome === "advance") {
        const { rows } = await tx.query(
          `update private.support_crm_handoffs set due_at=now()
            where id=(select id from private.support_crm_handoffs
              where market='PH' and status='retry' order by due_at,id limit 1)
            returning id`,
        );
        return rows.length
          ? "Sample CRM retry is due."
          : "No CRM retry is scheduled.";
      }
      await tx.exec("set local role service_role");
      const {
        rows: [job],
      } = await tx.query(
        "select * from public.claim_support_crm_handoffs('PH',1)",
      );
      if (!job) return "No CRM handoff is due.";
      const reference =
        outcome === "acknowledged" ? `sample-crm:${job.id}` : null;
      const {
        rows: [{ applied }],
      } = await tx.query(
        "select public.finish_support_crm_handoff($1,$2,$3,$4) as applied",
        [job.id, job.lease, outcome, reference],
      );
      if (!applied)
        throw new Error("The sample CRM result could not be recorded.");
      if (reference) return `Sample CRM acknowledged: ${reference}.`;
      return job.attempts < 5
        ? "Sample CRM timeout. Retry scheduled."
        : "Sample CRM timeout. Retry budget exhausted.";
    });
  }

  async function simulateSms(identity) {
    if (!isPhReviewer(identity))
      throw new Error("Use the PH reviewer with MFA for SMS simulation.");
    return pg.transaction(async (tx) => {
      await tx.exec("set local riway.sample_messaging_enabled='on'");
      await tx.exec("set local role service_role");
      const {
        rows: [{ result }],
      } = await tx.query(
        "select public.deliver_sample_sms_reminder() as result",
      );
      return {
        delivered: "Reminder delivered to the sample inbox.",
        suppressed: "Sample SMS reminder suppressed.",
        empty: "No sample SMS reminder is due.",
      }[result];
    });
  }

  async function render(res, identity, message) {
    const { rows: schedules } = await pg.query(
      "select s.id,p.name from private.replenishment_schedules s join public.products p on p.id=s.product_id where s.user_id=$1 and s.state='active' order by p.name",
      [identity?.id ?? null],
    );
    const { rows: orders } = await pg.query(
      `select id, user_id, status, payment_status, total_minor, currency, refunded_minor
      from public.orders where user_id=any($1::uuid[]) order by created_at desc limit 15`,
      [buyerIds],
    );
    const payNowOrders =
      identity?.id === users.manualSgBuyer
        ? (
            await pg.query(
              "select s.order_id,s.phase from private.stripe_checkouts s join public.orders o on o.id=s.order_id where o.user_id=$1 and s.paynow_configuration is not null order by o.created_at desc limit 15",
              [identity.id],
            )
          ).rows
        : [];
    const { rows: outbox } = await pg.query(
      `select order_id, id, event_type, status, attempts, last_error_code, ack_reference
      from private.compensation_volume_events order by created_at desc limit 15`,
    );
    const { rows: mail } = await pg.query(
      `select kind, status, count(*) as total from private.notification_jobs group by kind,status order by kind,status`,
    );
    const { rows: paidTickets } =
      identity?.id === users.reviewer && identity.aal === "aal2"
        ? await pg.query(
            "select id from private.test_event_tickets where event_id=$1 and status='paid' order by created_at limit 25",
            [ticketEvent],
          )
        : { rows: [] };
    const table = (
      headings,
      rows,
    ) => `<table><thead><tr>${headings.map((heading) => `<th scope="col">${heading}</th>`).join("")}</tr></thead>
      <tbody>${rows
        .map(
          (row) =>
            `<tr>${Object.values(row)
              .map((value) => `<td>${escape(value)}</td>`)
              .join("")}</tr>`,
        )
        .join("")}</tbody></table>`;
    const form = (controls) =>
      `<form method="post" action="${path}">${controls}</form>`;
    const button = (action, label) =>
      `<button name="action" value="${action}">${label}</button>`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${app}; frame-ancestors 'none'; base-uri 'none'`,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <title>RIWAY manual sandbox</title><style>
      body{font:1rem/1.55 system-ui,sans-serif;max-width:72rem;margin:2rem auto;padding:0 1.25rem;color:#18251f;background:#f7faf8}
      main{display:grid;gap:1rem}section{background:white;border:1px solid #cbd8d1;border-radius:.6rem;padding:1rem 1.25rem;overflow-x:auto}
      h1,h2,p{margin:.35rem 0 .7rem}button,select,input{font:inherit;margin:.2rem;padding:.35rem .5rem}
      button{color:white;background:#1d533c;border:0;border-radius:.3rem;cursor:pointer}a{color:#124b35;text-underline-offset:.2em;margin-right:.75rem}
      table{border-collapse:collapse;text-align:left}th,td{padding:.35rem .6rem;border-bottom:1px solid #dce5df}
      .status{background:#e3f2e7;padding:.75rem;overflow-wrap:anywhere}label{display:inline-block;margin-right:.5rem}
      </style><main><header><h1>RIWAY manual sandbox</h1><p>Disposable local data and synthetic identities. Provider outcome controls call the app’s database routines without sending money, mail, or data to a vendor.</p>
      <p><strong>Signed in as</strong> ${escape(identity?.label ?? "Signed out")}</p>${message ? `<p class="status" role="status">${escape(message)}</p>` : ""}</header>
      <section><h2>Switch identity</h2>${form(
        Object.entries(identities)
          .map(([k, v]) => button(`sign-in:${k}`, v.label))
          .join("") + button("sign-out", "Sign out"),
      )}
      <p>Use a private window for a second identity. To keep this console nearby, bookmark this address before signing in.</p>
      <p>${links([
        ["Home", "/"],
        ["Shop", "/shop"],
        ["Checkout review", "/checkout"],
        ["Account", "/account"],
        ["Membership", "/account/membership"],
        ["Verify existing RIWAY membership", "/account/membership/verify"],
        ["Orders", "/account/orders"],
        ["Privacy requests", "/account/privacy"],
        ["Communication preferences", "/account/preferences"],
        ["Staff", "/admin"],
      ])}</p></section>
      <section><h2>Guest verification inbox</h2><p>Sign out, then request a code at <a href="${app}/checkout">checkout</a> with <code>guest@example.invalid</code>. Return here in another tab to read the code. It expires in five minutes.</p>
      <p id="guest-code">${guestCode && guestCode.expires > Date.now() && guestCode.attempts < 5 ? `Code: <strong>${guestCode.code}</strong>` : "No active code."}</p></section>
      <section><h2>Place a synthetic order</h2><p>First link the first-time buyer at <a href="${app}/d/QAFIXTURE">QAFIXTURE</a>. The app's checkout page can review the quote. Use this form to create the order without opening a gateway.</p>
      ${form(`<input type="hidden" name="requestKey" value="${randomUUID()}">
      <label>Product <select name="product"><option value="membership">Synthetic membership package</option><option value="standard">Synthetic qualifying goods</option><option value="launch">Synthetic launch product</option></select></label>
      <label>Quantity <input type="number" name="quantity" min="1" max="5" value="1" required></label>
      <label>Fulfilment <select name="fulfilment"><option value="delivery">Delivery</option><option value="collection">Synthetic Manila centre</option></select></label>
      <label>Voucher <input name="voucher" maxlength="40"></label><br>
      <label><input type="checkbox" name="terms">Accept synthetic Terms of Sale</label>
      <label><input type="checkbox" name="membershipConsent">Accept synthetic membership terms and Code of Conduct</label><br>
      ${button("create", "Create pending order")}`)}
      ${table(["Order", "Buyer", "Status", "Payment", "Total minor", "Currency", "Refunded minor"], orders)}</section>
      <section><h2>Payment outcome</h2>
      ${form(`<label>Order <select name="order">${orders.map((o) => `<option value="${o.id}">${o.id.slice(0, 8)} · ${escape(o.payment_status)} · ${escape(o.status)}</option>`).join("")}</select></label>
      ${button("pay", "Simulate payment")} ${button("expire", "Simulate expiry")}`)}
      <p>Repeat a payment event for the same order to check duplicate handling.</p></section>
      <section><h2>Singapore PayNow sandbox</h2><p>Sign in as the SG sandbox buyer to create a synthetic SGD 5 order and simulate hosted payment outcomes.</p>
      ${
        identity?.id === users.manualSgBuyer
          ? form(`<input type="hidden" name="requestKey" value="${randomUUID()}">
        <label><input type="checkbox" name="terms">Accept synthetic Singapore Terms of Sale</label>
        ${button("paynow:create", "Create synthetic PayNow order")}`)
          : ""
      }
      ${
        payNowOrders.length
          ? form(`<label>PayNow order <select name="payNowOrder">${payNowOrders
              .map(
                (o) =>
                  `<option value="${o.order_id}">${o.order_id} · ${escape(o.phase)}</option>`,
              )
              .join("")}</select></label>
        ${button("paynow:processing", "Simulate unpaid PayNow return")}
        ${button("paynow:paid", "Simulate confirmed PayNow payment")}
        ${button("paynow:expired", "Simulate PayNow expiry")}`)
          : ""
      }
      ${
        payNowOrders.length
          ? `<p>${links(
              payNowOrders.map((o) => [
                `Order ${o.order_id.slice(0, 8).toUpperCase()}`,
                `/account/orders/${o.order_id}`,
              ]),
            )}</p>`
          : ""
      }
      </section>
      <section><h2>Replenishment</h2><p>${links([
        ["Your schedules", "/account/replenishment"],
        ["Staff schedule rules", "/admin/replenishment"],
      ])}</p>
      ${
        schedules.length
          ? form(`<label>Active schedule <select name="schedule">${schedules.map((s) => `<option value="${s.id}">${escape(s.name)}</option>`).join("")}</select></label>
      ${button("renewal-due", "Make next renewal due")} ${button("mandate-verified", "Simulate verified Stripe setup")}
      ${button("renewal-charge:succeeded", "Simulate automatic renewal payment")}
      ${button("renewal-charge:canceled", "Simulate automatic renewal decline")}`)
          : "<p>Start a schedule from an eligible paid delivery order first.</p>"
      }</section>
      <section><h2>Paid event sandbox</h2><p>${links([
        ["Synthetic paid event", ticketEventPath],
        ["Staff event ticket ledger", `/admin/events?event=${ticketEvent}`],
      ])}</p>
      <p>Approve capacity and ticket terms as the PH reviewer with MFA. Use a sandbox buyer to reserve and simulate a Stripe outcome.</p>
      ${form(`<label><input type="checkbox" name="ticketTerms">I accept the ticket terms shown on the event page.</label>
        ${button("ticket:reserve", "Reserve synthetic ticket")} ${button("ticket:paid", "Simulate test ticket payment")}
        ${button("ticket:expired", "Simulate test ticket expiry")}`)}
      ${
        paidTickets.length
          ? form(`<label>Paid ticket <select name="ticket">${paidTickets.map((t) => `<option value="${t.id}">${t.id}</option>`).join("")}</select></label>
        ${button("ticket:refund", "Simulate verified full ticket refund")}`)
          : ""
      }
      </section>
      <section><h2>Courier sandbox</h2><p>Create and pay for a synthetic delivery as a buyer. Use the PH reviewer with MFA to reserve a test shipment, record a carrier status and save a sample waybill.</p>
      ${form(`<label>Courier order <select name="courierOrder">${orders
        .filter((o) => o.payment_status === "paid")
        .map((o) => `<option value="${o.id}">${o.id}</option>`)
        .join("")}</select></label>
        ${button("courier:book", "Reserve synthetic courier shipment")} ${button("courier:ready", "Simulate carrier ready for pickup")}
        ${button("courier:waybill", "Save synthetic courier waybill")} ${button("courier:delivery_exception", "Simulate delivery exception")}
        ${button("courier:in_transit", "Simulate carrier in transit")} ${button("courier:delivered", "Simulate carrier delivered")}
        ${button("courier:cancelled", "Simulate carrier cancellation")}`)}
      </section>
      <section><h2>Provider outcomes</h2><p>${links([
        ["Membership review", "/admin/memberships"],
        ["Existing RIWAY member review", "/admin/memberships/verify"],
        ["Compensation", "/admin/compensation"],
        [
          "RIWAY acknowledgement reconciliation",
          "/admin/compensation/acknowledgements",
        ],
        ["Returns", "/admin/returns"],
        ["Billing documents", "/admin/billing"],
        ["Sandbox checkout tax", "/admin/billing/tax?market=PH"],
        ["Privacy case review", "/admin/privacy"],
        ["Integration monitoring", "/admin/monitoring"],
        ["Sales reports", "/admin/reports"],
      ])}</p>
      <p>Each control processes the next eligible event. A reversal waits for the original volume acknowledgement.</p>
      ${isPhReviewer(identity) ? form(button("comp:acknowledged", "Acknowledge compensation") + button("comp:pending", "Simulate pending compensation acknowledgement") + button("comp:mismatch", "Simulate mismatched compensation acknowledgement") + button("comp:retry", "Simulate compensation timeout") + button("comp:rejected", "Reject compensation")) : ""}
      ${table(["Order", "Event ID", "Event", "Status", "Attempts", "Error", "Acknowledgement"], outbox)}
      ${form(button("refund:succeeded", "Settle approved refund") + button("refund:failed", "Fail approved refund"))}</section>
      <section><h2>Notification queue</h2><p>Check that the application queues a notice once. Delivery is disabled.</p>
      ${form(button("queue-replenishment-reminders", "Check for due renewal reminders"))}
      ${
        isPhReviewer(identity)
          ? form(
              button("email:delivered", "Simulate test email delivery") +
                button("email:hard_bounce", "Simulate test email hard bounce"),
            )
          : ""
      }
      <p>${links([
        ["Email delivery monitoring", "/admin/monitoring?market=PH"],
        ["Approve and measure Magazine links", "/admin/magazine"],
        ["Sample SMS preference and inbox", "/account/preferences"],
      ])}</p>
      ${isPhReviewer(identity) ? form(button("sms:deliver", "Deliver next sample SMS reminder")) : ""}
      ${table(["Kind", "Status", "Count"], mail)}</section>
      <section><h2>Sample CRM</h2><p>${links([
        ["Submit a support request", "/support"],
        ["Queue a CRM handoff", "/admin/support"],
      ])}</p>
      <p>The handoff contains a case ID, an event ID, and a market. Use the PH reviewer with MFA to simulate a response for the first due handoff.</p>
      ${
        isPhReviewer(identity)
          ? form(
              button("crm:acknowledged", "Acknowledge sample CRM handoff") +
                button("crm:retry", "Simulate CRM timeout") +
                button("crm:advance", "Make the next CRM retry due"),
            )
          : ""
      }</section>
      <section><h2>More workflows</h2><p>${links([
        ["Distributor", "/distributor"],
        ["Library", "/distributor/library"],
        ["Events", "/events"],
        ["Consultations", "/account/consultations"],
        ["Preferences", "/account/preferences"],
        ["Privacy", "/account/privacy"],
        ["Assistant", "/account/assistant"],
      ])}
      <a href="/fixture/assistant-voice">Voice consent component</a></p></section></main></html>`);
  }

  return async (req, res, url) => {
    if (
      ["/auth/v1/otp", "/auth/v1/verify", "/auth/v1/logout"].includes(
        url.pathname,
      )
    ) {
      await guestAuth(req, res, url.pathname);
      return true;
    }
    if (url.pathname !== path) return false;
    const identity = activeIdentity(req, { ...identities, guest }, cookie);
    if (req.method === "GET") {
      await render(
        res,
        identity,
        url.searchParams.get("result")?.slice(0, 800),
      );
      return true;
    }
    if (
      req.method !== "POST" ||
      req.headers.origin !== fixture ||
      req.headers["sec-fetch-site"] === "cross-site" ||
      req.headers["content-type"] !== "application/x-www-form-urlencoded"
    ) {
      res.writeHead(403).end("Use the loopback sandbox form.");
      return true;
    }
    let body = "";
    for await (const chunk of req) {
      body += chunk.toString();
      if (Buffer.byteLength(body) > 4096) {
        res.writeHead(413).end("Fixture form is too large.");
        return true;
      }
    }
    const form = new URLSearchParams(body);
    const action = form.get("action") ?? "";
    const [kind, option] = action.split(":");
    if (kind === "sign-in" && Object.hasOwn(identities, option)) {
      const { id, name, aal, page } = identities[option];
      const encoded = Buffer.from(
        JSON.stringify(syntheticSession(id, name, aal)),
      ).toString("base64url");
      res.setHeader(
        "Set-Cookie",
        `${cookie}=base64-${encoded}; Path=/; SameSite=Lax; Max-Age=3600${secure}`,
      );
      res.writeHead(303, { Location: app + page }).end();
      return true;
    }
    if (action === "sign-out") {
      res.setHeader(
        "Set-Cookie",
        `${cookie}=; Path=/; SameSite=Lax; Max-Age=0${secure}`,
      );
      res.writeHead(303, { Location: path }).end();
      return true;
    }
    let message;
    try {
      if (action === "create") message = await createOrder(form, identity);
      else if (action === "paynow:create")
        message = await createOrder(form, identity, "SG");
      else if (
        kind === "paynow" &&
        ["processing", "paid", "expired"].includes(option)
      )
        message = await simulatePayNow(form, identity, option);
      else if (action === "queue-replenishment-reminders") {
        const queued = await pg.transaction(async (tx) => {
          await tx.exec("set local role service_role");
          const {
            rows: [{ count }],
          } = await tx.query(
            "select public.queue_replenishment_reminders() as count",
          );
          return count;
        });
        message = `${queued} renewal reminder${queued === 1 ? "" : "s"} queued. Email delivery is disabled.`;
      } else if (action === "renewal-due")
        message = await makeRenewalDue(form, identity);
      else if (action === "mandate-verified")
        message = await simulateMandate(form, identity);
      else if (
        kind === "renewal-charge" &&
        ["succeeded", "canceled"].includes(option)
      )
        message = await simulateRenewalCharge(form, identity, option);
      else if (
        kind === "ticket" &&
        ["reserve", "paid", "expired", "refund"].includes(option)
      )
        message = await simulateTicket(form, identity, option);
      else if (
        kind === "courier" &&
        [
          "book",
          "ready",
          "waybill",
          "delivery_exception",
          "in_transit",
          "delivered",
          "cancelled",
        ].includes(option)
      )
        message = await simulateCourier(form, identity, option);
      else if (action === "pay" || action === "expire")
        message = await payment(form, action);
      else if (
        kind === "comp" &&
        ["acknowledged", "pending", "mismatch", "retry", "rejected"].includes(
          option,
        )
      )
        message = await compensation(identity, option);
      else if (kind === "refund" && ["succeeded", "failed"].includes(option))
        message = await refund(option);
      else if (
        kind === "crm" &&
        ["acknowledged", "retry", "advance"].includes(option)
      )
        message = await simulateCrm(identity, option);
      else if (action === "sms:deliver") message = await simulateSms(identity);
      else if (
        kind === "email" &&
        ["delivered", "hard_bounce"].includes(option)
      )
        message = await simulateEmail(identity, option);
      else throw new Error("Choose a sandbox action.");
    } catch (error) {
      message = error.message;
    }
    res
      .writeHead(303, {
        Location: path + "?result=" + encodeURIComponent(message.slice(0, 800)),
      })
      .end();
    return true;
  };
}
