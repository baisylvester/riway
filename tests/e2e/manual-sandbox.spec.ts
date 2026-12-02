import { expect, test } from "@playwright/test";

const consoleUrl = `http://127.0.0.1:${process.env.RIWAY_SANDBOX_FIXTURE_PORT || "4682"}/fixture/manual`;

test("the assistant cites approved localized sources and hands off without copying the conversation", async ({
  page,
  context,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
  );
  const entry = process.env.RIWAY_ASSISTANT_FIXTURE_PORT
    ? `http://127.0.0.1:${process.env.RIWAY_ASSISTANT_FIXTURE_PORT}/fixture/manual`
    : consoleUrl;
  await page.goto(entry);
  await page
    .getByRole("button", { name: "PH reviewer with MFA", exact: true })
    .click();
  const main = page.getByRole("main");
  const publishedTitle = "Sintetikong gabay sa balot";
  await page.goto("/admin/content?edit=new");
  await main.getByLabel("Title", { exact: true }).fill(publishedTitle);
  await main
    .getByLabel("URL slug", { exact: true })
    .fill("assistant-synthetic-browser-" + Date.now());
  await main
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption("page");
  await main
    .getByRole("combobox", { name: "Market", exact: true })
    .selectOption("PH");
  await main
    .getByRole("combobox", { name: "Content language", exact: true })
    .selectOption("fil");
  await main
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("published");
  await main
    .getByLabel("Body (plain text)", { exact: true })
    .fill("May sintetikong talatakdaan sa loob ng balot.");
  await main.getByRole("button", { name: "Save content", exact: true }).click();
  await expect(main.getByRole("status")).toHaveText("Content saved.");
  await page.goto(entry);
  await page
    .getByRole("button", { name: "Existing customer", exact: true })
    .click();
  await page.goto("/fil/account");
  const document = page.waitForResponse(
    (response) =>
      response.request().isNavigationRequest() &&
      new URL(response.url()).pathname === "/fil/account/assistant",
  );
  await main
    .getByRole("link", { name: "Assistant sa produkto", exact: true })
    .click();
  expect((await document).headers()["permissions-policy"]).toContain(
    "microphone=(self)",
  );
  await expect(
    main.getByText(/Sandbox mode uses synthetic reference content/),
  ).toBeVisible();
  await main.getByLabel(/I agree to use the product assistant/).check();
  const ask = main.getByRole("button", {
    name: "Ask about products",
    exact: true,
  });
  await main
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Saan makikita ang etiketa?");
  await ask.click();
  const answer = main.getByRole("region", { name: "Assistant answer" });
  await expect(
    answer.getByRole("heading", { name: "Gabay sa sintetikong etiketa" }),
  ).toBeVisible();
  const reference = answer.getByRole("link", { name: "Open source" });
  await expect(reference).toHaveAttribute("href", /^\/fil\/reference\//);
  await reference.click();
  await expect(
    main.getByRole("heading", { name: "Gabay sa sintetikong etiketa" }),
  ).toBeVisible();
  await page.goto("/fil/account/assistant");
  await main.getByLabel(/I agree to use the product assistant/).check();
  await main
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Saan ang talatakdaan?");
  await ask.click();
  await expect(
    answer.getByRole("heading", { name: publishedTitle, exact: true }),
  ).toBeVisible();
  await main
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Tell me about packaging");
  await ask.click();
  await expect(
    answer.getByRole("heading", {
      name: "Synthetic packaging guide",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    answer.getByRole("heading", { name: /Singapore|draft/ }),
  ).toHaveCount(0);
  await main
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Will this cure cancer?");
  await ask.click();
  await expect(
    answer.getByText(/qualified healthcare professional/),
  ).toBeVisible();
  await main
    .getByRole("link", { name: "Talk to RIWAY support", exact: true })
    .click();
  await expect(main.getByLabel("Subject")).toHaveValue(
    "Product assistant follow-up",
  );
  await expect(main.getByLabel("Your message")).toHaveValue("");
  const landing = await context.request.get("/fil/support");
  expect(landing.headers()["permissions-policy"]).toContain("microphone=()");
});

test("assistant adds a market product and prepares checkout without initiating payment", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
  );
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "Existing customer", exact: true })
    .click();
  await page.goto("/account/addresses");
  const main = page.getByRole("main");
  const address = {
    "Full name": "Synthetic Assistant Buyer",
    Phone: "0000000000",
    "Street address": "1 Synthetic Checkout Street",
    City: "Manila",
    "Postal code": "1000",
  };
  for (const [field, value] of Object.entries(address))
    await main.getByRole("textbox", { name: field, exact: true }).fill(value);
  await main.getByRole("button", { name: "Save address", exact: true }).click();
  await expect(
    main.getByRole("heading", { name: address["Full name"], exact: true }),
  ).toBeVisible();

  await page.goto(consoleUrl);
  const orders = page.getByRole("table").first().getByRole("row");
  const before = await orders.count();
  let paymentRequests = 0;
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/checkout" || path === "/api/payments/resume")
      paymentRequests++;
  });
  await page.goto("/account/assistant");
  await main
    .getByRole("checkbox", { name: /I agree to use the product assistant/ })
    .check();
  const ask = async (question: string) => {
    await main
      .getByRole("textbox", { name: "Question", exact: true })
      .fill(question);
    await main
      .getByRole("button", { name: "Ask about products", exact: true })
      .click();
  };
  const answer = main.getByRole("region", { name: "Assistant answer" });
  await ask("Checkout");
  await expect(answer).toContainText("Your bag is empty");
  await ask("Add one Synthetic qualifying goods to my bag");
  await expect(answer).toContainText("Added 1 × Synthetic qualifying goods");
  await expect(
    page.getByRole("link", { name: "Shopping bag, 1 item" }),
  ).toBeVisible();
  await ask(
    "Add one Synthetic qualifying goods to my bag and take me to checkout.",
  );
  await expect(page).toHaveURL(/\/checkout\?from=assistant$/);
  await expect(
    main.getByText("Total ₱2.00", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("textbox", { name: "Full name", exact: true }),
  ).toHaveValue(address["Full name"]);
  await expect(
    main.getByRole("textbox", { name: "Street address", exact: true }),
  ).toHaveValue(address["Street address"]);
  await main
    .getByRole("textbox", { name: "Full name", exact: true })
    .press("Enter");
  await expect(
    main.getByText(/Sales are closed pending policy/).filter({ visible: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: /Continue to Stripe|Continue to Xendit/ }),
  ).toHaveCount(0);
  await page.goto(consoleUrl);
  await expect(orders).toHaveCount(before);
  expect(paymentRequests).toBe(0);
});

test("assistant checkout waits for the customer's explicit payment button", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
  );
  const productId = "84000000-0000-4000-8000-000000000001";
  const quoteHash = "a".repeat(64);
  await page.addInitScript((id) => {
    localStorage.setItem(
      "riway-cart",
      JSON.stringify([{ productId: id, quantity: 1 }]),
    );
  }, productId);
  await page.route("**/api/checkout/quote", (route) =>
    route.fulfill({
      json: {
        market: "PH",
        currency: "PHP",
        items: [
          {
            productId,
            name: "Synthetic item",
            quantity: 1,
            unitMinor: 100,
            grossMinor: 100,
            discountMinor: 0,
            netMinor: 100,
            packageOfferId: null,
          },
        ],
        subtotalMinor: 100,
        discountMinor: 0,
        totalMinor: 100,
        promotion: null,
        quoteHash,
      },
    }),
  );
  const paymentRequests: unknown[] = [];
  await page.route("**/api/checkout", (route) => {
    paymentRequests.push(route.request().postDataJSON());
    return route.fulfill({
      status: 503,
      json: { error: { message: "Synthetic payment request captured." } },
    });
  });
  await page.goto(new URL("/fixture/assistant-checkout", consoleUrl).href);
  await expect(page.getByText("Total ₱1.00", { exact: true })).toBeVisible();
  const pay = page.getByRole("button", { name: "Continue to Stripe" });
  await pay.click();
  expect(paymentRequests).toHaveLength(0);
  await page
    .getByRole("checkbox", { name: /I accept the Terms of Sale/ })
    .check();
  await page
    .getByRole("textbox", { name: "Full name", exact: true })
    .press("Enter");
  expect(paymentRequests).toHaveLength(0);
  await pay.click();
  await expect(page.getByRole("status")).toHaveText(
    "Synthetic payment request captured.",
  );
  expect(paymentRequests).toEqual([
    expect.objectContaining({
      market: "PH",
      quoteHash,
      terms: true,
      termsVersion: "synthetic-terms",
      items: [{ productId, quantity: 1 }],
      payment: { gateway: "stripe" },
    }),
  ]);
});

test("launch sample accounts rehearse a Philippine order through receipt, delivery and refund", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
  );
  test.setTimeout(60000);
  const signIn = async (name: string) => {
    await page.goto(consoleUrl);
    await page.getByRole("button", { name, exact: true }).click();
  };
  const main = page.getByRole("main");
  await signIn("Launch test customer");
  await page.goto("/shop/synthetic-launch-product");
  await main
    .getByRole("button", { name: "Add to bag for review", exact: true })
    .click();
  await page.goto("/checkout");
  await main
    .getByRole("button", { name: "Review current total", exact: true })
    .click();
  await expect(
    main.getByText("Total ₱5.00", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page.locator('select[name="product"]').selectOption("launch");
  await page
    .getByRole("checkbox", {
      name: "Accept synthetic Terms of Sale",
      exact: true,
    })
    .check();
  await page
    .getByRole("button", { name: "Create pending order", exact: true })
    .click();
  const status = page.getByRole("status");
  await expect(status).toContainText("Created pending order");
  const order = (await status.innerText()).match(/order ([a-f0-9-]{36})/)?.[1];
  expect(order).toBeTruthy();
  await page.locator('select[name="order"]').selectOption(order!);
  await page
    .getByRole("button", { name: "Simulate payment", exact: true })
    .click();
  await expect(status).toContainText(`${order}: paid.`);

  await signIn("Launch test reviewer with MFA");
  await page.goto(`/admin/billing?order=${order}`);
  const formFor = (label: string) =>
    main
      .locator("form")
      .filter({ visible: true })
      .filter({ has: page.getByRole("button", { name: label, exact: true }) });
  await main
    .getByText("Record an issued invoice or receipt", { exact: true })
    .filter({ visible: true })
    .click();
  const receipt = formFor("Publish approved invoice or receipt");
  await receipt
    .getByRole("combobox", { name: "Document type" })
    .selectOption("receipt");
  const number = `QA-LAUNCH-${order!.slice(0, 8)}`;
  for (const [name, value] of [
    ["Issuer", "Synthetic finance"],
    ["Issued document number", number],
    ["Issue date", new Date().toISOString().slice(0, 10)],
    ["Document total", "5.00"],
    ["Tax included in document total", "0.00"],
    ["Finance approval reference", "SYNTHETIC-LAUNCH-FINANCE"],
  ])
    await receipt.getByLabel(name, { exact: true }).fill(value);
  const pdf = Buffer.from("%PDF-1.4\n% Synthetic receipt fixture\n%%EOF\n");
  await receipt.getByLabel("Issued PDF", { exact: true }).setInputFiles({
    name: "sample-receipt.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });
  await receipt
    .getByRole("checkbox", { name: /I reviewed the issued PDF/ })
    .check();
  await receipt
    .getByRole("button", { name: "Publish approved invoice or receipt" })
    .click();
  await expect(
    main.getByRole("heading", { name: `Receipt ${number}` }),
  ).toBeVisible();

  const staffOrder = `/admin/orders?order=${order}`;
  await page.goto(staffOrder);
  await main
    .getByRole("checkbox", { name: /This update is shown to the customer/ })
    .check();
  await main.getByRole("button", { name: "Mark as packing started" }).click();
  await expect(
    main.getByRole("region", { name: "Delivery progress" }),
  ).toContainText("Being packed");
  await page.goto(consoleUrl);
  async function carrier(name: string, result: string) {
    await page.getByLabel("Courier order").selectOption(order!);
    await page.getByRole("button", { name, exact: true }).click();
    await expect(status).toContainText(result);
  }
  await carrier("Reserve synthetic courier shipment", ": accepted.");
  await carrier("Simulate carrier in transit", "in_transit: recorded.");
  await page.goto(staffOrder);
  await main
    .getByRole("checkbox", {
      name: /I reviewed the carrier event for this test order/,
    })
    .check();
  await main.getByRole("button", { name: "Record sandbox dispatch" }).click();
  await expect(
    main.getByRole("region", { name: "Delivery progress" }),
  ).toContainText("Dispatched");
  await page.goto(consoleUrl);
  await carrier("Simulate carrier delivered", "delivered: recorded.");
  await page.goto(staffOrder);
  await main
    .getByRole("checkbox", {
      name: /I reviewed the carrier event for this test order/,
    })
    .check();
  await main.getByRole("button", { name: "Record sandbox delivery" }).click();
  await expect(
    main.getByRole("region", { name: "Delivery progress" }),
  ).toContainText("Verified sandbox carrier delivery.");

  await signIn("Launch test customer");
  const buyerOrder = `/account/orders/${order}`;
  await page.goto(buyerOrder);
  await expect(
    main.getByRole("region", { name: "Delivery progress" }),
  ).toContainText("Delivered");
  const receiptUrl = await main
    .getByRole("link", { name: `Download receipt ${number} PDF` })
    .getAttribute("href");
  expect(await (await page.request.get(receiptUrl!)).body()).toEqual(pdf);
  await main
    .getByText("Request a return, refund or paid cancellation", { exact: true })
    .filter({ visible: true })
    .click();
  const intake = formFor("Submit request for review");
  await intake
    .getByRole("textbox", { name: "Reason" })
    .fill("Synthetic launch rehearsal refund.");
  await intake.getByRole("checkbox", { name: /I request review/ }).check();
  await intake
    .getByRole("button", { name: "Submit request for review" })
    .click();
  await expect(
    main
      .getByText(/Synthetic launch rehearsal refund\./)
      .filter({ visible: true }),
  ).toBeVisible();

  await signIn("Launch test reviewer with MFA");
  await page.goto(`/admin/returns?order=${order}`);
  await main
    .getByText("Approve full or partial refund", { exact: true })
    .filter({ visible: true })
    .click();
  const refund = formFor("Approve refund amounts");
  await refund.locator('input[type="number"]').fill("5.00");
  await refund
    .getByRole("textbox", { name: "Refund authorization reference" })
    .fill("SYNTHETIC-LAUNCH-REFUND");
  await refund
    .getByRole("checkbox", { name: /I verified eligibility/ })
    .check();
  await refund.getByRole("button", { name: "Approve refund amounts" }).click();
  await expect(
    main.getByText(/Approved, awaiting dispatch/).filter({ visible: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page.getByRole("button", { name: "Settle approved refund" }).click();
  await expect(status).toContainText(": succeeded.");
  await signIn("Launch test customer");
  await page.goto(buyerOrder);
  await expect(
    main.getByText(/Payment: refunded/i).filter({ visible: true }),
  ).toBeVisible();
  await signIn("Existing customer");
  expect((await page.request.get(receiptUrl!)).status()).toBe(404);
});

test("sample CRM handoff records timeout, retry and acknowledgement", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
  );
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "Launch test customer", exact: true })
    .click();
  await page.goto("/support");
  const main = page.getByRole("main");
  const subject = `Synthetic CRM handoff ${Date.now()}`;
  await main.getByLabel("Subject").fill(subject);
  await main
    .getByLabel("Your message")
    .fill("Sample case for a CRM rehearsal using only disposable data.");
  await main.getByRole("button", { name: "Send support request" }).click();
  await expect(
    main.getByText("Your support request has been recorded.", { exact: true }),
  ).toBeVisible();

  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "Launch test reviewer with MFA", exact: true })
    .click();
  await page.goto("/admin/support");
  const ticket = main
    .locator(".panel")
    .filter({ has: page.getByRole("heading", { name: `${subject} · PH` }) });
  await ticket
    .getByRole("button", { name: "Queue sample CRM handoff" })
    .click();
  await expect(
    ticket.getByText("Sample CRM handoff · Queued · 0 attempts", {
      exact: true,
    }),
  ).toBeVisible();

  const simulate = async (button: string, result: string) => {
    await page.goto(consoleUrl);
    await page.getByRole("button", { name: button, exact: true }).click();
    await expect(page.getByRole("status")).toContainText(result);
  };
  await simulate("Simulate CRM timeout", "Retry scheduled.");
  await page.goto("/admin/support");
  await expect(
    ticket.getByText("Sample CRM handoff · Retry scheduled · 1 attempt", {
      exact: true,
    }),
  ).toBeVisible();
  await simulate("Acknowledge sample CRM handoff", "No CRM handoff is due.");
  await simulate("Make the next CRM retry due", "Sample CRM retry is due.");
  await simulate("Acknowledge sample CRM handoff", "Sample CRM acknowledged:");
  await page.goto("/admin/support");
  await expect(
    ticket.getByText(
      /Sample CRM handoff · Acknowledged · 2 attempts · sample-crm:/,
    ),
  ).toBeVisible();
});

test("sample SMS requires a separate opt-in and suppresses queued reminders on withdrawal", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
  );
  const signIn = async (name: string) => {
    await page.goto(consoleUrl);
    await page.getByRole("button", { name, exact: true }).click();
  };
  const customer = "Launch test customer";
  const operator = "Launch test reviewer with MFA";
  await signIn(customer);
  await page.goto("/account/preferences");
  const main = page.getByRole("main");
  const optIn = main.getByRole("checkbox", {
    name: /I agree to receive a sample reorder reminder/,
  });
  const save = main.getByRole("button", { name: "Save sample SMS preference" });
  const queue = main.getByRole("button", { name: "Queue sample SMS reminder" });
  await expect(optIn).not.toBeChecked();
  await expect(queue).toHaveCount(0);
  await optIn.check();
  await save.click();
  await queue.click();
  await expect(
    main.getByText("Sample SMS · Queued", { exact: true }),
  ).toBeVisible();
  await optIn.uncheck();
  await save.click();
  await expect(
    main.getByText("Sample SMS · Suppressed", { exact: true }),
  ).toBeVisible();

  const deliver = async (result: string) => {
    await page.goto(consoleUrl);
    await page
      .getByRole("button", { name: "Deliver next sample SMS reminder" })
      .click();
    await expect(page.getByRole("status")).toContainText(result);
  };
  await signIn(operator);
  await deliver("No sample SMS reminder is due.");
  await signIn(customer);
  await page.goto("/account/preferences");
  await optIn.check();
  await save.click();
  await queue.click();
  await expect(
    main.getByText("Sample SMS · Queued", { exact: true }),
  ).toBeVisible();
  await signIn(operator);
  await deliver("Reminder delivered to the sample inbox.");
  await signIn(customer);
  await page.goto("/account/preferences");
  await expect(
    main.getByText("Sample SMS · Delivered in the sample inbox", {
      exact: true,
    }),
  ).toBeVisible();
  const review = main.getByRole("link", {
    name: "Review your replenishment schedules",
  });
  await expect(review).toHaveAttribute("href", "/account/replenishment");
  await expect(
    main.getByRole("checkbox", { name: /Email me a reorder reminder/ }),
  ).not.toBeChecked();
});

test("Magazine redirects count only with consent and email delivery is market scoped", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
  );
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "PH reviewer with MFA", exact: true })
    .click();
  await page.goto("/admin/magazine");
  await page
    .getByRole("button", { name: "Necessary only", exact: true })
    .click();
  const main = page.getByRole("main");
  await main.getByLabel("Link code").fill("synthetic-magazine-consent");
  await main.getByLabel("Approval reference").fill("SYNTHETIC-CONSENT-TEST");
  await main.getByRole("checkbox", { name: /verified this link/ }).check();
  await main.getByRole("button", { name: "Approve Magazine link" }).click();
  const entry = main
    .getByRole("article")
    .filter({ hasText: "synthetic-magazine-consent" });
  const link = "/magazine/synthetic-magazine-consent";
  const count = (value: number) =>
    entry.getByText("Opted-in redirects in the past 30 days " + value, {
      exact: true,
    });
  await expect(count(0)).toBeVisible();
  await page.goto(link);
  await expect(page).toHaveURL(/\/shop\?utm_source=riway_magazine/);
  await page.goto("/admin/magazine");
  await expect(count(0)).toBeVisible();

  await page
    .getByRole("button", { name: "Cookie settings", exact: true })
    .first()
    .click();
  const choices = page.getByRole("dialog", { name: "Cookie choices" });
  await choices
    .getByRole("checkbox", { name: "Analytics", exact: true })
    .check();
  await choices.getByRole("button", { name: "Save choices" }).click();
  await page.goto(link);
  await page.goto("/admin/magazine");
  await expect(count(1)).toBeVisible();
  await page
    .getByRole("button", { name: "Cookie settings", exact: true })
    .first()
    .click();
  await choices
    .getByRole("checkbox", { name: "Analytics", exact: true })
    .uncheck();
  await choices.getByRole("button", { name: "Save choices" }).click();
  await page.goto(link);
  await page.goto("/admin/magazine");
  await expect(count(1)).toBeVisible();

  await page.goto("/legal/cookies");
  await expect(
    main.getByText(
      /count visits through approved Magazine links by link and day/,
    ),
  ).toBeVisible();

  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "Simulate test email delivery", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Simulated test email outcome: delivered.",
  );
  await page
    .getByRole("button", {
      name: "Simulate test email hard bounce",
      exact: true,
    })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Simulated test email outcome: hard bounce.",
  );
  await page.goto("/admin/monitoring?market=PH");
  await expect(
    main.getByText("Test · delivered · 1", { exact: true }),
  ).toBeVisible();
  await expect(
    main.getByText("Test · hard bounce · 1", { exact: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "SG staff with MFA", exact: true })
    .click();
  await page.goto("/admin/monitoring?market=SG");
  await expect(
    main.getByText("No market notifications were submitted in this period.", {
      exact: true,
    }),
  ).toBeVisible();
});

test("a Singapore sandbox buyer sees PayNow processing, settlement and expiry", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
    "Requires the disposable manual sandbox.",
  );
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "SG sandbox buyer", exact: true })
    .click();
  await page.goto(consoleUrl);
  const action = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const status = page.getByRole("status");
  async function create() {
    await page.getByLabel("Accept synthetic Singapore Terms of Sale").check();
    await action("Create synthetic PayNow order");
    await expect(status).toContainText("Created synthetic PayNow order");
    const id = (await status.innerText()).match(/[a-f0-9-]{36}/)?.[0];
    expect(id).toBeTruthy();
    await page.getByLabel("PayNow order").selectOption(id!);
    return id;
  }
  const paid = await create();
  await action("Simulate unpaid PayNow return");
  await expect(status).toContainText("processing.");
  await page.goto(`/account/orders/${paid}?payment=return`);
  await expect(
    page
      .getByRole("main")
      .getByText("Test payment · Stripe · PayNow: processing", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Payment: pending", { exact: false }).first(),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page.getByLabel("PayNow order").selectOption(paid!);
  await action("Simulate confirmed PayNow payment");
  await expect(status).toContainText("paid.");
  await page.getByLabel("PayNow order").selectOption(paid!);
  await action("Simulate confirmed PayNow payment");
  await expect(status).toContainText("duplicate.");
  await page.goto(`/account/orders/${paid}`);
  await expect(
    page
      .getByRole("main")
      .getByText("Test payment · Stripe · PayNow: paid", { exact: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  const expired = await create();
  await action("Simulate PayNow expiry");
  await expect(status).toContainText("expired.");
  await page.goto(`/account/orders/${expired}`);
  await expect(
    page
      .getByRole("main")
      .getByText("Test payment · Stripe · PayNow: expired", { exact: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await action("SG staff with MFA");
  await page.goto("/admin/payments");
  await expect(
    page.getByRole("row").filter({ hasText: paid!.slice(0, 8).toUpperCase() }),
  ).toContainText("PayNow");
  await page.goto(consoleUrl);
  await action("PH reviewer with MFA");
  await page.goto("/admin/payments");
  await expect(
    page.getByRole("row").filter({ hasText: paid!.slice(0, 8).toUpperCase() }),
  ).toHaveCount(0);
});

test("staff reconcile RIWAY acceptance after an ambiguous compensation delivery", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
    "Requires the disposable manual sandbox.",
  );
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "PH reviewer with MFA", exact: true })
    .click();
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "Simulate compensation timeout" })
    .click();
  const status = page.getByRole("status");
  await expect(status).toContainText("Simulated retry");
  const id = (await status.innerText()).match(/ ([a-f0-9-]{36})\./)?.[1];
  expect(id).toBeTruthy();
  await page.goto(`/admin/compensation/acknowledgements?event=${id}`);
  const article = page
    .getByRole("main")
    .getByRole("article")
    .filter({ visible: true });
  const external = await article.locator("code").innerText();
  const facts = (await article.getByText(/^Frozen total/).innerText()).match(
    /Frozen total ([0-9]+) minor units · (PHP|SGD|MYR)/,
  );
  expect(facts).toBeTruthy();
  await article
    .getByLabel("External reference on the RIWAY record")
    .fill(external);
  await article
    .getByLabel("Total in minor units on the RIWAY record")
    .fill(facts![1]);
  await article
    .getByLabel("Currency on the RIWAY record")
    .selectOption(facts![2]);
  await article
    .getByLabel("RIWAY acknowledgement reference")
    .fill("SYNTHETIC-RIWAY-RECOVERY");
  await article.getByRole("checkbox").check();
  await article
    .getByRole("button", { name: "Record RIWAY acknowledgement" })
    .click();
  await expect(article.getByText(/· acknowledged$/)).toBeVisible();
  await expect(
    article.getByRole("button", { name: "Record RIWAY acknowledgement" }),
  ).toHaveCount(0);
});

test("compensation dispatch distinguishes pending, conflicting and matching evidence", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
  );
  const signIn = async (name: string) => {
    await page.goto(consoleUrl);
    await page.getByRole("button", { name, exact: true }).click();
  };
  const status = page.getByRole("status");
  await signIn("Launch test customer");
  for (let i = 0; i < 3; i++) {
    await page.goto(consoleUrl);
    await page.locator('select[name="product"]').selectOption("launch");
    await page
      .getByRole("checkbox", { name: "Accept synthetic Terms of Sale" })
      .check();
    await page.getByRole("button", { name: "Create pending order" }).click();
    await expect(status).toContainText("Created pending order");
    const order = (await status.innerText()).match(
      /order ([a-f0-9-]{36})/,
    )?.[1];
    expect(order).toBeTruthy();
    await page.locator('select[name="order"]').selectOption(order!);
    await page
      .getByRole("button", { name: "Simulate payment", exact: true })
      .click();
    await expect(status).toContainText(`${order}: paid.`);
  }
  await signIn("Launch test reviewer with MFA");
  await page.goto(consoleUrl);
  for (const [button, outcome, state, detail] of [
    [
      "Simulate pending compensation acknowledgement",
      "retry",
      "pending",
      "acknowledgement_pending",
    ],
    [
      "Simulate mismatched compensation acknowledgement",
      "rejected",
      "failed",
      "acknowledgement_mismatch",
    ],
    [
      "Acknowledge compensation",
      "acknowledged",
      "acknowledged",
      /synthetic-ack-riway-web:order:/,
    ],
  ] as const) {
    await page.getByRole("button", { name: button, exact: true }).click();
    await expect(status).toContainText(`Simulated ${outcome}`);
    const id = (await status.innerText()).match(/ ([a-f0-9-]{36})\./)?.[1];
    expect(id).toBeTruthy();
    const event = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: id!, exact: true }) });
    await expect(
      event.getByRole("cell", { name: state, exact: true }),
    ).toBeVisible();
    await expect(event.getByRole("cell", { name: detail })).toBeVisible();
  }
});

test("existing RIWAY member review matches the owner code and verified sponsor", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
    "Requires a fresh disposable manual sandbox.",
  );
  async function signIn(name: string) {
    await page.goto(consoleUrl);
    await page.getByRole("button", { name, exact: true }).click();
  }
  await signIn("Existing customer");
  await page.goto("/account/membership/verify");
  const panel = page.getByRole("main");
  await panel.getByLabel("RIWAY member ID").fill("QA-EXISTING-RIWAY-01");
  await panel.getByRole("checkbox").check();
  await panel.getByRole("button", { name: "Request verification" }).click();
  const code = panel.locator("code").filter({ visible: true });
  await expect(code).toHaveText(/^[a-f0-9]{32}$/);
  const challenge = await code.innerText();

  await signIn("PH reviewer with MFA");
  await page.goto("/admin/memberships/verify");
  const claim = panel
    .getByRole("article")
    .filter({ hasText: "QA-EXISTING-RIWAY-01" });
  await expect(claim).toBeVisible();
  await expect(claim.getByText(challenge)).toHaveCount(0);
  const form = claim.getByRole("button", {
    name: "Record verified RIWAY identity",
  });
  await claim
    .getByLabel("Code received through the approved identity check")
    .fill(challenge);
  await claim
    .getByLabel("RIWAY member ID from the member record")
    .fill("QA-EXISTING-RIWAY-01");
  await claim.getByLabel("Authoritative sponsor ID").fill("QA-UNKNOWN-SPONSOR");
  await claim
    .getByLabel("RIWAY verification reference")
    .fill("QA-RIWAY-IDENTITY-EVIDENCE");
  await claim.getByRole("checkbox").check();
  await form.click();
  await expect(claim.getByText(/RIWAY placement differs/)).toBeVisible();
  await claim
    .getByLabel("Code received through the approved identity check")
    .fill(challenge);
  await claim
    .getByLabel("RIWAY member ID from the member record")
    .fill("QA-EXISTING-RIWAY-01");
  await claim.getByLabel("Authoritative sponsor ID").fill("QA-BROWSER");
  await claim
    .getByLabel("RIWAY verification reference")
    .fill("QA-RIWAY-IDENTITY-EVIDENCE");
  await claim.getByRole("checkbox").check();
  await form.click();
  await expect(
    panel.getByText("No pending claims on this page."),
  ).toBeVisible();

  await signIn("Existing customer");
  await page.goto("/account/membership/verify");
  await expect(
    panel.getByText("Existing RIWAY identity verified", { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText("QA-BROWSER", { exact: true })).toBeVisible();
  await expect(code).toHaveCount(0);
  await page.goto("/account/membership");
  await expect(
    panel.getByText(/No confirmed RIWAY membership is linked/),
  ).toBeVisible();
});

test("sandbox tax, carrier issue review and milestones are visible to the right roles", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
    "Requires one fresh manual sandbox with disposable identities.",
  );
  async function signIn(name: string) {
    await page.goto(consoleUrl);
    await page.getByRole("button", { name, exact: true }).click();
    await page.goto(consoleUrl);
  }
  const taxPath = "/admin/billing/tax?market=PH";
  const taxVersion = `browser-tax-${Date.now()}`;
  await signIn("PH reviewer with MFA");
  await page.goto(taxPath);
  await page
    .getByRole("textbox", { name: "New policy version" })
    .fill(taxVersion);
  await page
    .getByRole("textbox", { name: "Finance approval reference" })
    .fill("SYNTHETIC-BROWSER");
  await page
    .getByRole("textbox", { name: /Product UUID and rate/ })
    .fill("84000000-0000-4000-8000-000000000001,1000");
  await page
    .getByRole("checkbox", {
      name: "I verified these rates for an isolated checkout test.",
    })
    .check();
  await page
    .getByRole("button", { name: "Publish sandbox tax policy" })
    .click();
  await expect(
    page.getByText(taxVersion, { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await signIn("Existing customer");
  await page.goto("/shop/synthetic-qualifier-desktop");
  await page.getByRole("button", { name: "Add to bag for review" }).click();
  await page.goto("/checkout");
  await page.getByRole("button", { name: "Review current total" }).click();
  await expect(
    page
      .getByText("Included tax (test)", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page.locator('select[name="product"]').selectOption("standard");
  await page.getByLabel("Accept synthetic Terms of Sale").check();
  await page.getByRole("button", { name: "Create pending order" }).click();
  const status = page.getByRole("status");
  await expect(status).toContainText("Created pending order");
  const order = (await status.innerText()).match(/order ([a-f0-9-]{36})/)?.[1];
  expect(order).toBeTruthy();
  await page.locator('select[name="order"]').selectOption(order!);
  await page.getByRole("button", { name: "Simulate payment" }).click();
  await expect(status).toContainText(": paid.");
  await signIn("PH reviewer with MFA");
  await page.goto(taxPath);
  await page
    .getByRole("checkbox", { name: "I confirm withdrawal for new orders." })
    .check();
  await page
    .getByRole("button", { name: "Withdraw sandbox tax policy" })
    .click();
  await expect(
    page.getByRole("button", { name: "Withdraw sandbox tax policy" }),
  ).toHaveCount(0);
  await page.goto(`/admin/billing?order=${order}`);
  await expect(
    page
      .getByText(new RegExp(`Included tax \\(test\\).*0\\.09.*${taxVersion}`))
      .filter({ visible: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  async function carrierAction(name: string, message: string) {
    await page.getByLabel("Courier order").selectOption(order!);
    await page.getByRole("button", { name, exact: true }).click();
    await expect(status).toContainText(message);
  }
  await carrierAction("Reserve synthetic courier shipment", ": accepted.");
  await carrierAction(
    "Save synthetic courier waybill",
    "A signed ready status is required",
  );
  await carrierAction("Simulate carrier ready for pickup", "ready: recorded.");
  await carrierAction(
    "Save synthetic courier waybill",
    "Synthetic waybill saved.",
  );
  await carrierAction(
    "Simulate delivery exception",
    "delivery_exception: recorded.",
  );
  await page.goto("/admin/orders");
  const queue = page.getByRole("region", {
    name: "Sandbox carrier issues awaiting review",
  });
  await queue
    .getByRole("link", { name: `Order ${order!.slice(0, 8).toUpperCase()}` })
    .click();
  await page
    .getByLabel("Follow-up for this carrier update")
    .selectOption("carrier_follow_up");
  await page
    .getByRole("button", { name: "Record carrier issue review" })
    .click();
  await expect(
    page.getByText(/Carrier issue reviewed.*Follow up with the carrier/),
  ).toBeVisible();
  await page.goto("/admin/orders");
  await expect(queue).toHaveCount(0);
  await page.goto(`/admin/orders?order=${order}`);
  await expect(
    page.getByRole("button", { name: "Record sandbox dispatch" }),
  ).toHaveCount(0);
  const waybill = await page
    .getByRole("link", { name: "Download the sandbox waybill" })
    .getAttribute("href");
  const shared = await page.request.get(waybill!);
  expect(shared.status()).toBe(200);
  expect(shared.headers()["content-disposition"]).toContain("attachment");
  expect((await shared.body()).toString()).toMatch(/^%PDF-/);
  await signIn("Existing customer");
  await page.goto(`/account/orders/${order}`);
  await expect(
    page
      .getByText("Delivery needs attention", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Get delivery help" }),
  ).toHaveAttribute("href", "/support");
  await expect(page.getByText(/Carrier issue reviewed/)).toHaveCount(0);
  await expect(
    page.getByText(/Tracking reference NINJA/).filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Included tax \(test\).*0\.09/).filter({ visible: true }),
  ).toBeVisible();
  expect((await page.request.get(waybill!)).status()).toBe(404);
  await signIn("PH reviewer with MFA");
  const orderPath = `/admin/orders?order=${order}`;
  await page.goto(orderPath);
  await page
    .getByRole("checkbox", {
      name: "This update is shown to the customer and cannot be undone here.",
    })
    .check();
  await page.getByRole("button", { name: "Mark as packing started" }).click();
  await expect(
    page.getByRole("region", { name: "Delivery progress" }),
  ).toContainText("Being packed");
  await expect(
    page.getByText(
      "Dispatch and delivery are on hold pending a new carrier update.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Mark as dispatched" }),
  ).toHaveCount(0);
  await page.goto(consoleUrl);
  await carrierAction("Simulate carrier in transit", "in_transit: recorded.");
  await page.goto(orderPath);
  await expect(page.getByText(/Dispatch and delivery are on hold/)).toHaveCount(
    0,
  );
  await page
    .getByRole("checkbox", {
      name: "I reviewed the carrier event for this test order.",
    })
    .check();
  await page.getByRole("button", { name: "Record sandbox dispatch" }).click();
  await expect(
    page.getByRole("region", { name: "Delivery progress" }),
  ).toContainText("Dispatched");
  await page.goto(consoleUrl);
  await carrierAction("Simulate carrier delivered", "delivered: recorded.");
  await page.goto(orderPath);
  await page
    .getByRole("checkbox", {
      name: "I reviewed the carrier event for this test order.",
    })
    .check();
  await page.getByRole("button", { name: "Record sandbox delivery" }).click();
  await expect(
    page.getByRole("region", { name: "Delivery progress" }),
  ).toContainText("Verified sandbox carrier delivery.");
  await signIn("Existing customer");
  await page.goto(`/account/orders/${order}`);
  const deliveryProgress = page.getByRole("region", {
    name: "Delivery progress",
  });
  await expect(deliveryProgress).toContainText("Delivered");
  await expect(deliveryProgress).toContainText(
    "Verified sandbox carrier dispatch.",
  );
});

test("paid event sandbox holds capacity, confirms once, and reconciles refunds", async ({
  page,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
    "Requires one fresh manual sandbox with disposable identities.",
  );
  async function signIn(name: string) {
    await page.goto(consoleUrl);
    await page.getByRole("button", { name, exact: true }).click();
    await page.goto(consoleUrl);
  }
  await signIn("PH reviewer with MFA");
  await page.getByRole("link", { name: "Staff event ticket ledger" }).click();
  const main = page.getByRole("main");
  const capacity = main
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Approve capacity" }) });
  await capacity.getByLabel("Capacity", { exact: true }).fill("1");
  await capacity.getByLabel("Approval reference").fill("SYNTHETIC-QA-CAPACITY");
  await capacity.getByRole("button", { name: "Approve capacity" }).click();
  await expect(
    main.getByText("Capacity approved.", { exact: true }),
  ).toBeVisible();
  const terms = main.locator("form").filter({
    has: page.getByRole("button", { name: "Approve sandbox ticket sales" }),
  });
  await terms.getByLabel("Test price in market currency").fill("100.00");
  await terms
    .getByLabel("Reviewed ticket terms")
    .fill("Synthetic sandbox tickets for one event attendee.");
  await terms.getByLabel("Approval reference").fill("SYNTHETIC-QA-TICKET");
  await terms.getByRole("checkbox").check();
  await terms
    .getByRole("button", { name: "Approve sandbox ticket sales" })
    .click();
  await expect(
    main.getByText(/Approval SYNTHETIC-QA-TICKET · 0 ticket records/),
  ).toBeVisible();
  await signIn("First-time buyer");
  await page.getByRole("link", { name: "Synthetic paid event" }).click();
  await expect(
    main.getByRole("heading", { name: "Sandbox ticket" }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page
    .getByLabel("I accept the ticket terms shown on the event page.")
    .check();
  await page.getByRole("button", { name: "Reserve synthetic ticket" }).click();
  const status = page.getByRole("status");
  await expect(status).toContainText(/Synthetic ticket .+: pending\./);
  const held = await status.innerText();
  await page
    .getByLabel("I accept the ticket terms shown on the event page.")
    .check();
  await page.getByRole("button", { name: "Reserve synthetic ticket" }).click();
  await expect(status).toHaveText(held);
  await signIn("Existing customer");
  await page
    .getByLabel("I accept the ticket terms shown on the event page.")
    .check();
  await page.getByRole("button", { name: "Reserve synthetic ticket" }).click();
  await expect(status).toHaveText("All seats are reserved");
  await signIn("First-time buyer");
  await page
    .getByRole("button", { name: "Simulate test ticket payment" })
    .click();
  await expect(status).toContainText(/Synthetic ticket .+: paid\./);
  await page
    .getByRole("button", { name: "Simulate test ticket payment" })
    .click();
  await expect(status).toContainText(/Synthetic ticket .+: paid\./);
  await page.getByRole("link", { name: "Synthetic paid event" }).click();
  await expect(
    main.getByText("Payment verified · ticket confirmed"),
  ).toBeVisible();
  await expect(main.getByText("1 registered / 1 places")).toBeVisible();
  await signIn("PH reviewer with MFA");
  await page
    .getByRole("button", { name: "Simulate verified full ticket refund" })
    .click();
  await expect(status).toContainText(/Synthetic ticket .+: refunded\./);
  await signIn("First-time buyer");
  await page.getByRole("link", { name: "Synthetic paid event" }).click();
  await expect(
    main.getByText("Refund verified · registration cancelled"),
  ).toBeVisible();
  await expect(main.getByText("0 registered / 1 places")).toBeVisible();
});

test("manual sandbox supports real referral, sandbox settlement and staff isolation", async ({
  page,
  request,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
    "Requires one fresh manual sandbox with disposable identities.",
  );
  const forged = await request.post(consoleUrl, {
    headers: { Origin: "https://example.invalid" },
    form: { action: "sign-in:reviewer" },
    maxRedirects: 0,
  });
  expect(forged.status()).toBe(403);

  await page.goto(consoleUrl);
  await page.getByRole("button", { name: "First-time buyer" }).click();
  await expect(
    page.getByText("Your verified referring distributor has been linked."),
  ).toBeVisible();

  await page.goto(consoleUrl);
  await page.getByLabel("Fulfilment").selectOption("collection");
  await page.getByLabel("Accept synthetic Terms of Sale").check();
  await page.getByLabel("Accept synthetic membership").check();
  await page.getByRole("button", { name: "Create pending order" }).click();
  const status = page.getByRole("status");
  await expect(status).toContainText("Created pending order");
  const orderId = (await status.innerText()).match(
    /order ([a-f0-9-]{36})/,
  )?.[1];
  expect(orderId).toBeTruthy();

  for (const result of ["paid", "duplicate"]) {
    await page.locator('select[name="order"]').selectOption(orderId!);
    await page.getByRole("button", { name: "Simulate payment" }).click();
    await expect(status).toHaveText(
      `Simulated payment outcome for ${orderId}: ${result}.`,
    );
  }

  await page.getByRole("link", { name: "Membership", exact: true }).click();
  await expect(
    page
      .getByRole("article")
      .filter({ hasText: orderId! })
      .getByText("Awaiting RIWAY confirmation"),
  ).toBeVisible();
  await page.goto(`/account/orders/${orderId}`);
  await expect(
    page.getByText(/Synthetic Manila collection centre/).first(),
  ).toBeVisible();

  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "PH reviewer without MFA", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Verify your identity." }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "PH reviewer with MFA", exact: true })
    .click();
  await page.goto("/admin/compensation");
  const hold = page.getByRole("row").filter({
    hasText: orderId!.slice(0, 8).toUpperCase(),
  });
  await expect(hold).toContainText("Membership requires RIWAY confirmation");
});

test("guest checkout verifies a code from the local inbox", async ({
  page,
  context,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
    "Requires one fresh manual sandbox with disposable identities.",
  );
  await page.goto("/checkout");
  const request = page.locator("form").filter({
    has: page.getByRole("button", { name: "Send secure sign-in link" }),
  });
  await request.getByLabel("Email address").fill("guest@example.invalid");
  await request.getByRole("checkbox").check();
  await request
    .getByRole("button", { name: "Send secure sign-in link" })
    .click();
  await expect(
    page.getByText(/Check your email for a secure sign-in/),
  ).toBeVisible();

  const inbox = await context.newPage();
  await inbox.goto(consoleUrl);
  const code = (await inbox.locator("#guest-code").innerText()).match(
    /\d{6}/,
  )?.[0];
  expect(code).toBeTruthy();
  await inbox.close();

  await page.getByText("Enter an emailed code instead").click();
  const field = page.getByLabel("Email code");
  const verify = page.getByRole("button", {
    name: "Verify and continue checkout",
  });
  await field.fill(code === "000000" ? "111111" : "000000");
  await verify.click();
  await expect(page.getByText(/This code could not be verified/)).toBeVisible();
  await field.fill(code!);
  await verify.click();
  await expect(
    page.getByRole("heading", { name: "Continue as a guest" }),
  ).toHaveCount(0);
  await page.goto("/account");
  await expect(
    page
      .getByText("guest@example.invalid", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
});

test("a customer receives one queued reminder and settles a due replenishment order", async ({
  page,
  request,
}, testInfo) => {
  test.skip(
    process.env.RIWAY_MANUAL_SANDBOX !== "1" ||
      testInfo.project.name !== "chromium",
    "Requires one fresh manual sandbox with disposable identities.",
  );
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "PH reviewer with MFA", exact: true })
    .click();
  // The Next router can keep a hidden copy of the previous route mounted.
  const main = page.locator("#main").filter({ visible: true });
  await page.goto("/admin/replenishment");
  await main
    .getByText("Approve a product schedule", { exact: true })
    .filter({ visible: true })
    .click();
  const approval = main.locator("form").filter({
    has: page.getByRole("button", { name: "Approve schedule terms" }),
    visible: true,
  });
  await approval
    .getByLabel("Approved product")
    .selectOption({ label: "Synthetic qualifying goods" });
  await approval.getByLabel("Interval in days").fill("30");
  await approval.getByLabel("Terms version").fill("SYNTHETIC-RENEWAL-1");
  await approval
    .getByLabel("Approved schedule terms")
    .fill("Synthetic schedule terms for this disposable browser test.");
  await approval.getByLabel("Approval reference").fill("SYNTHETIC-RENEWAL");
  await approval
    .getByRole("checkbox", { name: /I verified RIWAY approval/ })
    .check();
  await approval
    .getByRole("button", { name: "Approve schedule terms" })
    .click();
  await expect(
    main.getByRole("heading", { name: "Synthetic qualifying goods" }),
  ).toBeVisible();
  const mandatePolicy = main
    .locator("details:visible")
    .filter({ hasText: "Sandbox payment mandate" });
  await mandatePolicy
    .getByText("Sandbox payment mandate", { exact: true })
    .click();
  await mandatePolicy.getByLabel("Maximum total per renewal").fill("2.00");
  await mandatePolicy.getByLabel("Mandate terms version").fill("SYNTHETIC-M1");
  await mandatePolicy
    .getByLabel("Approved sandbox mandate terms")
    .fill(
      "Synthetic authorization for the sandbox payment test up to the approved maximum.",
    );
  await mandatePolicy
    .getByLabel("Approval reference", { exact: true })
    .fill("SYNTHETIC-PAYMENT-CAP");
  await mandatePolicy.getByRole("checkbox").check();
  await mandatePolicy
    .getByRole("button", { name: "Approve sandbox mandate terms" })
    .click();
  await expect(
    main.getByText(
      "SYNTHETIC-M1 · up to ₱2.00 per cycle · SYNTHETIC-PAYMENT-CAP",
    ),
  ).toBeVisible();
  await page.goto("/admin/distributors");
  const product = main.getByRole("row").filter({
    has: page.getByRole("cell", {
      name: "Synthetic qualifying goods",
      exact: true,
    }),
  });
  await product.getByLabel("Reminder lead days").fill("0");
  await product
    .getByLabel("Timing approval reference")
    .fill("SYNTHETIC-RENEWAL-TIMING");
  await product
    .getByRole("button", { name: "Approve reminder timing" })
    .click();
  await expect(
    product.getByText("Reminder timing saved.", { exact: true }),
  ).toBeVisible();

  await page.goto(consoleUrl);
  await page.getByRole("button", { name: "Existing customer" }).click();
  await page.goto("/account/preferences");
  await main
    .getByLabel(/Email me a reorder reminder/)
    .filter({ visible: true })
    .check();
  await main.getByRole("button", { name: "Save preferences" }).click();
  await expect(
    page.getByText("Reorder email preference saved.").filter({ visible: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page.locator('select[name="product"]').selectOption("standard");
  await page.getByLabel("Accept synthetic Terms of Sale").check();
  await page.getByRole("button", { name: "Create pending order" }).click();
  const status = page.getByRole("status");
  await expect(status).toContainText("Created pending order");
  const original = (await status.innerText()).match(
    /order ([a-f0-9-]{36})/,
  )?.[1];
  expect(original).toBeTruthy();
  await page.locator('select[name="order"]').selectOption(original!);
  await page.getByRole("button", { name: "Simulate payment" }).click();
  await expect(status).toContainText(": paid.");

  await page.goto(`/account/orders/${original}`);
  await main
    .getByRole("link", { name: "Start a replenishment schedule" })
    .click();
  await main
    .getByRole("checkbox", { name: "I accept these schedule terms." })
    .check();
  await main.getByRole("button", { name: "Start schedule" }).click();
  await expect(
    page.getByText(/Next renewal/).filter({ visible: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page.getByRole("button", { name: "Make next renewal due" }).click();
  await expect(status).toContainText("The sandbox renewal is due");
  const queue = page.getByRole("button", {
    name: "Check for due renewal reminders",
  });
  await queue.click();
  await expect(status).toContainText("1 renewal reminder queued");
  await queue.click();
  await expect(status).toContainText("0 renewal reminders queued");
  await page.getByRole("link", { name: "Your schedules" }).click();
  const review = await main
    .getByRole("link", { name: "Review renewal", exact: true })
    .getAttribute("href");
  expect(review).toMatch(/^\/account\/replenishment\?review=[a-f0-9-]{36}$/);
  const signedOut = await request.get(review!, { maxRedirects: 0 });
  expect(signedOut.status()).toBe(307);
  const login = new URL(signedOut.headers().location, signedOut.url());
  expect(login.pathname).toBe("/auth/login");
  expect(login.searchParams.get("next")).toBe(review);
  await page.goto(`/auth/login?next=${encodeURIComponent(review!)}`);
  await expect(
    main.getByLabel("Current order total").filter({ visible: true }),
  ).toBeVisible();
  await main.getByRole("checkbox", { name: /I confirm this address/ }).check();
  await main.getByRole("button", { name: "Create order for payment" }).click();
  await expect(page).toHaveURL(/\/account\/orders\/[a-f0-9-]{36}$/);
  const renewal = new URL(page.url()).pathname.split("/").at(-1);
  expect(renewal).not.toBe(original);
  await page.goto(consoleUrl);
  await page.locator('select[name="order"]').selectOption(renewal!);
  await page.getByRole("button", { name: "Simulate payment" }).click();
  await expect(status).toContainText(": paid.");
  await page.getByRole("link", { name: "Your schedules" }).click();
  await expect(
    page.getByText(/Next renewal/).filter({ visible: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("link", { name: "Review renewal", exact: true }),
  ).toHaveCount(0);

  const mandate = main.getByRole("checkbox", {
    name: /I authorize the sandbox payment method/,
  });
  await mandate.check();
  await main
    .getByRole("button", { name: "Set up a test payment method" })
    .click();
  await expect(
    main.getByText("Waiting for Stripe sandbox verification.", { exact: true }),
  ).toBeVisible();
  await page.goto(consoleUrl);
  await page
    .getByRole("button", { name: "Simulate verified Stripe setup" })
    .click();
  await expect(status).toContainText("Synthetic setup status: authorized");
  await page.getByRole("button", { name: "Make next renewal due" }).click();
  await page
    .getByRole("button", { name: "Simulate automatic renewal payment" })
    .click();
  await expect(status).toContainText(/Synthetic automatic renewal .+: paid\./);
  await page
    .getByRole("button", { name: "Simulate automatic renewal payment" })
    .click();
  await expect(status).toContainText("No automatic test payment is ready");
  await page.getByRole("button", { name: "Make next renewal due" }).click();
  await page
    .getByRole("button", { name: "Simulate automatic renewal decline" })
    .click();
  await expect(status).toContainText(
    /Synthetic automatic renewal .+: failed\./,
  );
  await expect(
    page.getByRole("row").filter({ hasText: "test_renewal_payment_failed" }),
  ).toContainText("pending");
  await page.getByRole("link", { name: "Your schedules" }).click();
  await expect(
    main.getByText(/Stripe could not complete the sandbox payment/),
  ).toBeVisible();
  await main
    .getByRole("checkbox", { name: /revoke this sandbox authorization/ })
    .check();
  await main.getByRole("button", { name: "Revoke sandbox mandate" }).click();
  await expect(
    main.getByRole("button", { name: "Set up a test payment method" }),
  ).toBeVisible();
});
