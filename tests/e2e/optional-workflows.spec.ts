import { test, expect, type BrowserContext } from "@playwright/test";
test.skip(
  process.env.RIWAY_DISPOSABLE_BROWSER !== "1",
  "Requires the disposable local database/Auth fixture; never run against hosted identities.",
);
const users = {
  customer: "81000000-0000-4000-8000-000000000001",
  distributor: "81000000-0000-4000-8000-000000000002",
  editor: "81000000-0000-4000-8000-000000000003",
  reviewer: "81000000-0000-4000-8000-000000000004",
  memberDesktop: "81000000-0000-4000-8000-000000000005",
  memberMobile: "81000000-0000-4000-8000-000000000006",
};
// The production router retains prior pages hidden in the DOM. Text assertions
// and clicks target the visible page; raw response/ownership checks stay exact.
async function identity(context: BrowserContext, role: keyof typeof users) {
  const user = {
    id: users[role],
    email: `${role}@example.invalid`,
    email_confirmed_at: "2026-11-25T00:00:00Z",
    app_metadata: { provider: "email" },
    user_metadata: {},
  };
  const payload = {
    sub: user.id,
    role: "authenticated",
    aud: "authenticated",
    aal: ["editor", "reviewer"].includes(role) ? "aal2" : "aal1",
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
  };
  const token = [
    Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    "synthetic-fixture-signature",
  ].join(".");
  const session = {
    access_token: token,
    refresh_token: "synthetic-refresh",
    expires_at: payload.exp,
    expires_in: 3600,
    token_type: "bearer",
    user,
  };
  await context.addCookies([
    {
      name: "sb-127-auth-token",
      value:
        "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"),
      domain: "127.0.0.1",
      path: "/",
      httpOnly: false,
      sameSite: "Lax",
    },
  ]);
}
test.describe.configure({ mode: "serial" });

test("approved Magazine links resolve by market and stop resolving after withdrawal", async ({
  page,
  context,
  request,
}, testInfo) => {
  const code = `magazine-qa-${testInfo.project.name}`;
  await identity(context, "reviewer");
  await page.goto("/admin/magazine");
  const main = page.getByRole("main");
  await main.getByLabel("Link code").fill(code);
  await main.getByLabel("Destination").selectOption("product");
  await main
    .getByLabel("Product slug for a product page")
    .fill("synthetic-qualifier-desktop");
  await main.getByLabel("Approval reference").fill("SYNTHETIC-MAGAZINE");
  await main
    .getByLabel("I verified this link with the Magazine owner.")
    .check();
  await main.getByRole("button", { name: "Approve Magazine link" }).click();
  const entry = main.getByRole("article").filter({ hasText: code });
  await expect(
    entry.getByRole("link", { name: "Open Magazine link" }),
  ).toHaveAttribute("href", `/magazine/${code}?market=PH`);

  const url = `/magazine/${code}?lang=fil&next=https://example.invalid`;
  const open = await request.get(url, { maxRedirects: 0 });
  expect(open.status()).toBe(307);
  expect(open.headers().location).toBe(
    `/fil/shop/synthetic-qualifier-desktop?utm_source=riway_magazine&utm_medium=app&utm_campaign=${code}`,
  );
  expect(open.headers()["cache-control"]).toContain("no-store");
  const wrong = await request.get(url, {
    maxRedirects: 0,
    headers: { Cookie: "riway-market=SG" },
  });
  expect(wrong.headers().location).toBe("/shop");

  const portable = `/magazine/${code}?market=PH&lang=fil`;
  const forged = await request.post(portable, {
    maxRedirects: 0,
    headers: { Origin: "https://example.invalid" },
  });
  expect(forged.status()).toBe(403);
  await context.addCookies([
    {
      name: "riway-market",
      value: "SG",
      domain: new URL(page.url()).hostname,
      path: "/",
    },
  ]);
  await page.goto(portable);
  await expect(
    main.getByRole("heading", { name: "Open the Philippines shop?" }),
  ).toBeVisible();
  const shopCookie = async () =>
    (await context.cookies()).find(({ name }) => name === "riway-market")
      ?.value;
  expect(await shopCookie()).toBe("SG");
  await main.getByRole("button", { name: "Continue to Philippines" }).click();
  await expect(page).toHaveURL(
    new RegExp(
      `/fil/shop/synthetic-qualifier-desktop\\?.*utm_campaign=${code}`,
    ),
  );
  expect(await shopCookie()).toBe("PH");
  await page.goto("/admin/magazine");

  await entry.getByRole("checkbox").check();
  await entry.getByRole("button", { name: "Withdraw Magazine link" }).click();
  await expect(entry.getByText(/Withdrawn/)).toBeVisible();
  const closed = await request.get(url, { maxRedirects: 0 });
  expect(closed.headers().location).toBe("/fil/shop");
  const closedPortable = await request.get(portable, {
    maxRedirects: 0,
    headers: { Cookie: "riway-market=SG" },
  });
  expect(closedPortable.headers().location).toBe("/shop");
});

test("a qualifying purchase releases held volume only after matched RIWAY evidence", async ({
  page,
  context,
  browser,
}) => {
  const mobile = test.info().project.name === "mobile";
  const memberId = mobile
    ? "SYNTHETIC-RIWAY-MOBILE"
    : "SYNTHETIC-RIWAY-DESKTOP";
  await identity(context, mobile ? "memberMobile" : "memberDesktop");
  await page.goto("/account/membership");
  const purchase = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Synthetic membership package" }),
  });
  await expect(purchase).toContainText("Awaiting RIWAY confirmation");
  const orderId = (await purchase.getByRole("link").getAttribute("href"))
    ?.split("/")
    .at(-1);
  expect(orderId).toBeTruthy();
  await page.goto("/admin/compensation");
  await expect(
    page.getByText("Staff access required.").filter({ visible: true }),
  ).toBeVisible();

  const staffContext = await browser.newContext();
  try {
    await identity(staffContext, "reviewer");
    const staff = await staffContext.newPage();
    await staff.goto("/admin/compensation");
    const heldOrder = staff.getByRole("row").filter({
      has: staff.getByRole("cell", {
        name: orderId!.slice(0, 8).toUpperCase(),
        exact: true,
      }),
    });
    await expect(heldOrder).toContainText(
      "Membership requires RIWAY confirmation",
    );
    await staff.goto("/admin/memberships");
    const review = staff.getByRole("article").filter({
      hasText: orderId!,
    });
    await review
      .getByText("Confirm an existing RIWAY record", { exact: true })
      .filter({ visible: true })
      .click();
    const confirm = review.getByRole("button", {
      name: "Confirm verified RIWAY record",
    });
    async function submit(sponsor: string) {
      await review
        .getByLabel("Existing RIWAY member ID")
        .filter({ visible: true })
        .fill(memberId);
      await review
        .getByLabel("Sponsor member ID shown in RIWAY")
        .filter({ visible: true })
        .fill(sponsor);
      await review
        .getByLabel("Market shown in RIWAY")
        .filter({ visible: true })
        .selectOption("PH");
      await review
        .getByLabel("Tier code shown in RIWAY")
        .filter({ visible: true })
        .fill("SYNTHETIC_STARTER");
      await review
        .getByLabel("Verification reference")
        .filter({ visible: true })
        .fill("SYNTHETIC-BROWSER-VERIFICATION");
      await review
        .getByRole("checkbox", { name: /I verified the customer/ })
        .check();
      await confirm.click();
    }
    await submit("SYNTHETIC-WRONG-SPONSOR");
    await expect(review.getByRole("status")).toContainText(
      "Reconcile the records before confirming.",
    );
    await page.goto("/account/membership");
    await expect(purchase).toContainText("Awaiting RIWAY confirmation");
    await submit("QA-BROWSER");
    await expect(review).toContainText("Confirmed by RIWAY");
    await staff.goto("/admin/compensation");
    await expect(heldOrder).toHaveCount(0);
    await page.reload();
    await expect(purchase).toContainText("Confirmed by RIWAY");
    await expect(purchase).toContainText(memberId);
  } finally {
    await staffContext.close();
  }
});

test("customer requests a return; staff approve, cancel before dispatch and record actual goods", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  await identity(context, "customer");
  await page.goto("/account/orders");
  const orderLink = page
    .locator('a.order-row[href^="/account/orders/"]')
    .nth(test.info().project.name === "mobile" ? 0 : 1);
  const orderPath = await orderLink.getAttribute("href");
  expect(orderPath).toMatch(/\/account\/orders\/[0-9a-f-]{36}$/);
  await orderLink.click();
  const returns = page.getByRole("region", { name: "Returns and refunds" });
  await returns
    .getByText("Request a return, refund or paid cancellation", { exact: true })
    .filter({ visible: true })
    .click();
  const intake = returns
    .locator("form")
    .filter({ visible: true })
    .filter({
      has: page.getByRole("button", { name: "Submit request for review" }),
    });
  await intake
    .getByLabel("Reason", { exact: true })
    .filter({ visible: true })
    .fill("Synthetic return request for disposable browser verification.");
  await intake
    .getByLabel(/I request review/)
    .filter({ visible: true })
    .check();
  await intake
    .getByRole("button", { name: "Submit request for review" })
    .click();
  await expect(
    returns.getByText(/Synthetic return request/).filter({ visible: true }),
  ).toBeVisible();
  await expect(
    returns.getByRole("button", { name: "Approve refund amounts" }),
  ).toHaveCount(0);
  await identity(context, "distributor");
  await page.goto(orderPath!);
  await expect(
    page.getByRole("region", { name: "Returns and refunds" }),
  ).toHaveCount(0);
  await identity(context, "reviewer");
  await page.goto("/admin/returns");
  await page
    .getByText("Approve market refund policy", { exact: true })
    .filter({ visible: true })
    .click();
  const policy = page
    .locator("form")
    .filter({ visible: true })
    .filter({
      has: page.getByRole("button", {
        name: "Approve refund policy",
        exact: true,
      }),
    });
  await policy
    .getByLabel("Policy version", { exact: true })
    .filter({ visible: true })
    .fill(`QA-BROWSER-${test.info().project.name}`);
  await policy
    .getByLabel("Approved customer-facing terms", { exact: true })
    .filter({ visible: true })
    .fill("Synthetic refund terms for a disposable local browser test only.");
  await policy
    .getByLabel("This policy permits partial refunds.", { exact: true })
    .filter({ visible: true })
    .check();
  await policy
    .getByLabel("Approval reference", { exact: true })
    .filter({ visible: true })
    .fill("QA-BROWSER-POLICY");
  await policy
    .getByLabel(/I verified RIWAY finance/)
    .filter({ visible: true })
    .check();
  await policy
    .getByRole("button", { name: "Approve refund policy", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /Current policy/ }),
  ).toBeVisible();
  await page.goto(`/admin/returns?order=${orderPath!.split("/").at(-1)}`);
  await page
    .getByText("Approve full or partial refund", { exact: true })
    .filter({ visible: true })
    .click();
  const approval = page
    .locator("form")
    .filter({ visible: true })
    .filter({
      has: page.getByRole("button", {
        name: "Approve refund amounts",
        exact: true,
      }),
    });
  await approval.locator('input[type="number"]').fill("0.40");
  await approval
    .getByLabel("Refund authorization reference", { exact: true })
    .filter({ visible: true })
    .fill("QA-BROWSER-REFUND");
  await approval
    .getByLabel(/I verified eligibility/)
    .filter({ visible: true })
    .check();
  await approval
    .getByRole("button", { name: "Approve refund amounts", exact: true })
    .click();
  await expect(
    page.getByText(/Approved, awaiting dispatch/).filter({ visible: true }),
  ).toBeVisible();
  await page
    .getByText("Refund management", { exact: true })
    .filter({ visible: true })
    .click();
  const management = page
    .locator("form")
    .filter({ visible: true })
    .filter({
      has: page.getByRole("button", {
        name: "Record refund management",
        exact: true,
      }),
    });
  await management
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("cancel");
  await management
    .getByLabel(/I checked the original merchant/)
    .filter({ visible: true })
    .check();
  await management
    .getByRole("button", { name: "Record refund management", exact: true })
    .click();
  await expect(
    page.getByText(/Cancelled before dispatch/).filter({ visible: true }),
  ).toBeVisible();
  await page
    .getByText("Record physical goods received", { exact: true })
    .filter({ visible: true })
    .click();
  const receipt = page
    .locator("form")
    .filter({ visible: true })
    .filter({
      has: page.getByRole("button", {
        name: "Record goods receipt",
        exact: true,
      }),
    });
  await receipt
    .getByLabel("Quantity received", { exact: true })
    .filter({ visible: true })
    .fill("1");
  await receipt
    .getByLabel("Unique receipt reference", { exact: true })
    .filter({ visible: true })
    .fill("QA-BROWSER-RECEIPT");
  await receipt
    .getByLabel(/I verified the physical quantity/)
    .filter({ visible: true })
    .check();
  await receipt
    .getByRole("button", { name: "Record goods receipt", exact: true })
    .click();
  await expect(receipt.getByRole("status")).toContainText(
    "Returned-goods receipt recorded",
  );
  await page
    .getByText("Resolve this case", { exact: true })
    .filter({ visible: true })
    .click();
  const resolution = page
    .locator("form")
    .filter({ visible: true })
    .filter({
      has: page.getByRole("button", {
        name: "Record case resolution",
        exact: true,
      }),
    });
  await resolution
    .getByLabel("Customer-facing explanation", { exact: true })
    .filter({ visible: true })
    .fill("Synthetic review completed. No gateway refund was dispatched.");
  await resolution
    .getByLabel(/I checked all refunds/)
    .filter({ visible: true })
    .check();
  await resolution
    .getByRole("button", { name: "Record case resolution", exact: true })
    .click();
  await expect(
    page
      .getByText(
        "Synthetic review completed. No gateway refund was dispatched.",
        { exact: true },
      )
      .filter({ visible: true }),
  ).toBeVisible();
  const withdraw = page
    .locator("form")
    .filter({ visible: true })
    .filter({
      has: page.getByRole("button", {
        name: "Withdraw future policy",
        exact: true,
      }),
    });
  await withdraw
    .getByLabel(/Withdraw from future quotes/)
    .filter({ visible: true })
    .check();
  await withdraw
    .getByRole("button", { name: "Withdraw future policy", exact: true })
    .click();
  await expect(
    page
      .getByText("Approve market refund policy", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await identity(context, "customer");
  await page.goto(orderPath!);
  await expect(
    page
      .getByText(
        "Synthetic review completed. No gateway refund was dispatched.",
        { exact: true },
      )
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Cancelled before dispatch/).filter({ visible: true }),
  ).toBeVisible();
});
test("market staff approve and withdraw a bonus campaign; customers cannot access its controls", async ({
  page,
  context,
}) => {
  const mobile = test.info().project.name === "mobile";
  const qualifier = mobile
    ? "84000000-0000-4000-8000-000000000003"
    : "84000000-0000-4000-8000-000000000001";
  const gift = mobile
    ? "84000000-0000-4000-8000-000000000004"
    : "84000000-0000-4000-8000-000000000002";
  await identity(context, "reviewer");
  await page.goto("/admin/bonuses");
  await page
    .getByText("Approve a campaign", { exact: true })
    .filter({ visible: true })
    .click();
  const form = page
    .locator("form")
    .filter({ visible: true })
    .filter({
      has: page.getByRole("button", {
        name: "Approve bonus campaign",
        exact: true,
      }),
    });
  const name = `Synthetic campaign ${test.info().project.name}`;
  await form
    .getByLabel("Name", { exact: true })
    .filter({ visible: true })
    .fill(name);
  await form
    .getByLabel("Qualifying product ID", { exact: true })
    .filter({ visible: true })
    .fill(qualifier);
  await form
    .getByLabel("Minimum qualifying quantity", { exact: true })
    .filter({ visible: true })
    .fill("1");
  await form
    .getByLabel("Bonus physical product ID", { exact: true })
    .filter({ visible: true })
    .fill(gift);
  await form
    .getByLabel("Bonus quantity per qualifying quantity", { exact: true })
    .filter({ visible: true })
    .fill("1");
  await form
    .getByLabel("Maximum bonus units per order", { exact: true })
    .filter({ visible: true })
    .fill("1");
  await form
    .getByLabel("Maximum campaign bonus units", { exact: true })
    .filter({ visible: true })
    .fill("5");
  await form
    .getByLabel("Start timestamp (UTC ISO 8601)", { exact: true })
    .filter({ visible: true })
    .fill(new Date(Date.now() - 3600000).toISOString());
  await form
    .getByLabel("End timestamp (UTC ISO 8601)", { exact: true })
    .filter({ visible: true })
    .fill(new Date(Date.now() + 86400000).toISOString());
  await form
    .getByLabel("Approved return terms", { exact: true })
    .filter({ visible: true })
    .fill("Synthetic return terms for disposable browser acceptance only.");
  await form
    .getByLabel("Approval reference", { exact: true })
    .filter({ visible: true })
    .fill("SYNTHETIC-ONLY");
  await form
    .getByLabel(/I approve retaining paid campaign/)
    .filter({ visible: true })
    .check();
  await form
    .getByLabel(/I approve these exact quantities/)
    .filter({ visible: true })
    .check();
  await form
    .getByRole("button", { name: "Approve bonus campaign", exact: true })
    .click();
  const card = page
    .locator("article")
    .filter({ visible: true })
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(card).toContainText("0 / 5 units allocated");
  await card
    .getByLabel("Withdrawal reference", { exact: true })
    .filter({ visible: true })
    .fill("SYNTHETIC-WITHDRAW");
  await card
    .getByLabel("Confirm withdrawal from future quotes.", { exact: true })
    .filter({ visible: true })
    .check();
  await card
    .getByRole("button", { name: "Withdraw bonus campaign", exact: true })
    .click();
  await expect(card).toContainText("Withdrawn");
  await page.reload();
  await expect(card).toContainText("Withdrawn");
  await identity(context, "customer");
  await page.goto("/admin/bonuses");
  await expect(
    page.getByRole("button", { name: "Approve bonus campaign", exact: true }),
  ).toHaveCount(0);
});
test("customer books, reschedules and cancels; records persist through page reload", async ({
  page,
  context,
}) => {
  await identity(context, "customer");
  await page.goto("/account/consultations?distributor=QAFIXTURE");
  await expect(
    page.getByRole("heading", { name: "Consultations", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel(/Available time/)
    .filter({ visible: true })
    .selectOption({ index: 1 });
  await page
    .getByLabel(
      "I confirm this time and agree to share my booking with this distributor.",
    )
    .filter({ visible: true })
    .check();
  await page
    .getByRole("button", { name: "Book consultation", exact: true })
    .click();
  await expect(
    page
      .getByText("Consultation booked. You can review it below.")
      .filter({ visible: true }),
  ).toBeVisible();
  await page.reload();
  const booking = page
    .locator("article")
    .filter({ visible: true })
    .filter({ hasText: "Booking reference:" })
    .first();
  await expect(booking).toContainText("booked");
  const previousTime = await booking.getByRole("status").first().textContent();
  await booking
    .getByLabel(/New time/)
    .filter({ visible: true })
    .selectOption({ index: 1 });
  await booking
    .getByLabel(
      "I confirm this time and agree to share my booking with this distributor.",
    )
    .filter({ visible: true })
    .check();
  await booking
    .getByRole("button", { name: "Reschedule consultation" })
    .click();
  await expect(booking.getByRole("status").first()).not.toHaveText(
    previousTime!,
  );
  await page.reload();
  await expect(booking.getByRole("status").first()).not.toHaveText(
    previousTime!,
  );
  await booking
    .getByLabel("Confirm cancellation")
    .filter({ visible: true })
    .check();
  await booking.getByRole("button", { name: "Cancel consultation" }).click();
  await expect(booking).toContainText("cancelled");
  await page.reload();
  await expect(
    page
      .locator("article")
      .filter({ visible: true })
      .filter({ hasText: "Booking reference:" })
      .first(),
  ).toContainText("cancelled");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
});

test("event capacity, cancellation and staff check-in persist across customer and staff views", async ({
  page,
  context,
}) => {
  const mobile = test.info().project.name === "mobile";
  const eventId = mobile
    ? "83000000-0000-4000-8000-000000000002"
    : "83000000-0000-4000-8000-000000000001";
  const slug = mobile ? "synthetic-event-mobile" : "synthetic-event";
  await identity(context, "reviewer");
  await page.goto(`/admin/events?event=${eventId}`);
  await page
    .getByLabel("Capacity", { exact: true })
    .filter({ visible: true })
    .fill("1");
  await page
    .getByLabel("Approval reference", { exact: true })
    .filter({ visible: true })
    .fill("SYNTHETIC-CAPACITY");
  await page.getByRole("button", { name: "Approve capacity" }).click();
  await expect(
    page
      .getByText("Capacity approved.", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await identity(context, "customer");
  await page.goto(`/events/${slug}`);
  await page.getByRole("button", { name: "Register for event" }).click();
  await expect(
    page
      .getByText("Your registration is confirmed.", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page
      .getByText("1 registered / 1 places", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await identity(context, "distributor");
  await page.goto(`/events/${slug}`);
  await page.getByRole("button", { name: "Register for event" }).click();
  await expect(
    page
      .getByText("Registration is unavailable for this event.", {
        exact: true,
      })
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancel registration" }),
  ).toHaveCount(0);
  await identity(context, "customer");
  await page.goto(`/events/${slug}`);
  await page
    .getByLabel("I confirm cancellation.")
    .filter({ visible: true })
    .check();
  await page.getByRole("button", { name: "Cancel registration" }).click();
  await expect(
    page
      .getByText("Your registration · cancelled", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await identity(context, "distributor");
  await page.goto(`/events/${slug}`);
  await page.getByRole("button", { name: "Register for event" }).click();
  await expect(
    page
      .getByText("Your registration is confirmed.", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await identity(context, "reviewer");
  await page.goto(`/admin/events?event=${eventId}`);
  await page
    .getByLabel("I verified this attendee’s registration.")
    .filter({ visible: true })
    .check();
  await page.getByRole("button", { name: "Check in attendee" }).click();
  await expect(
    page
      .getByText("Attendee · registered · Checked in", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page
      .getByText("Attendee · registered · Checked in", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
});
test("communication consent saves and personal export stays in the current account", async ({
  page,
  context,
}) => {
  await identity(context, "customer");
  await page.goto("/account/preferences");
  await page
    .getByLabel(/Email me a reorder reminder/)
    .filter({ visible: true })
    .check();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(
    page.getByText("Reorder email preference saved.").filter({ visible: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByLabel(/Email me a reorder reminder/).filter({ visible: true }),
  ).toBeChecked();
  const response = await context.request.get("/api/account/export");
  expect(response.status()).toBe(200);
  const data = await response.json();
  expect(data.subjectId).toBe(users.customer);
  expect(JSON.stringify(data)).not.toContain("reviewer@example.invalid");
});
test("privacy staff can apply and release an approved market reminder restriction", async ({
  page,
  context,
  browser,
}) => {
  const owner =
    test.info().project.name === "mobile" ? "memberMobile" : "memberDesktop";
  await identity(context, owner);
  await page.goto("/account/privacy");
  await page.getByLabel("Request type").selectOption("restriction");
  await page
    .getByLabel("How can we help?")
    .fill(
      "Please restrict optional reorder and replenishment reminders in my market.",
    );
  await page.getByRole("button", { name: "Submit request" }).click();
  const request = page.getByRole("link", {
    name: "Open request →",
    exact: true,
  });
  await expect(request).toBeVisible();
  const caseId = (await request.getAttribute("href"))!.split("/").at(-1);

  const staffContext = await browser.newContext();
  try {
    await identity(staffContext, "reviewer");
    const staff = await staffContext.newPage();
    await staff.goto(`/admin/privacy/${caseId}`);
    await staff
      .getByLabel("Identity-verification reference")
      .fill("SYNTHETIC-VERIFY");
    await staff
      .getByLabel("Message to the account holder")
      .fill("Your identity was verified for this optional reminder request.");
    await staff.getByRole("button", { name: "Save review" }).click();
    const apply = staff.locator("form").filter({
      has: staff.getByRole("heading", { name: "Apply reminder restriction" }),
    });
    await apply.getByLabel("Approval reference").fill("SYNTHETIC-APPROVAL");
    await apply
      .getByLabel("Message to the account holder")
      .fill(
        "We approved and applied your reminder restriction for this market.",
      );
    await apply.getByRole("checkbox").check();
    await apply
      .getByRole("button", { name: "Apply reminder restriction" })
      .click();
    const release = staff.locator("form").filter({
      has: staff.getByRole("heading", {
        name: "Release reminder restriction",
      }),
    });
    await expect(release).toBeVisible();
    await page.goto("/account/preferences");
    const restricted = page.getByText(
      "Optional reminders are paused by a privacy restriction in Philippines.",
      { exact: true },
    );
    await expect(restricted).toBeVisible();
    await release.getByLabel("Approval reference").fill("SYNTHETIC-RELEASE");
    await release
      .getByLabel("Message to the account holder")
      .fill("We approved release of your optional reminder restriction.");
    await release.getByRole("checkbox").check();
    await release
      .getByRole("button", { name: "Release reminder restriction" })
      .click();
    await expect(apply).toBeVisible();
    await page.reload();
    await expect(restricted).toHaveCount(0);
  } finally {
    await staffContext.close();
  }
});

test("an approved billing attachment is available only to the order owner and scoped staff", async ({
  page,
  context,
  browser,
}) => {
  const project = test.info().project.name;
  await identity(
    context,
    project === "mobile" ? "memberMobile" : "memberDesktop",
  );
  await page.goto("/account/membership");
  const purchase = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Synthetic membership package" }),
  });
  const order = (await purchase.getByRole("link").getAttribute("href"))!
    .split("/")
    .at(-1);
  expect(order).toBeTruthy();
  const number = `QA-INVOICE-${project}`;
  const pdf = Buffer.from(
    "%PDF-1.4\nSynthetic browser attachment fixture\n%%EOF\n",
  );
  const staffContext = await browser.newContext();
  const otherContext = await browser.newContext();
  try {
    await identity(staffContext, "reviewer");
    const staff = await staffContext.newPage();
    await staff.goto(`/admin/billing?order=${order}`);
    await staff
      .getByText("Record an issued invoice or receipt", { exact: true })
      .filter({ visible: true })
      .click();
    await staff.getByLabel("Issuer", { exact: true }).fill("Synthetic finance");
    await staff.getByLabel("Issued document number").fill(number);
    await staff
      .getByLabel("Issue date")
      .fill(new Date().toISOString().slice(0, 10));
    await staff.getByLabel("Document total", { exact: true }).fill("5.00");
    await staff.getByLabel("Tax included in document total").fill("0.00");
    await staff
      .getByLabel("Finance approval reference")
      .fill("SYNTHETIC-FINANCE");
    await staff.getByLabel("Issued PDF", { exact: true }).setInputFiles({
      name: "synthetic-invoice.pdf",
      mimeType: "application/pdf",
      buffer: pdf,
    });
    await staff
      .getByRole("checkbox", { name: /I reviewed the issued PDF/ })
      .check();
    await staff
      .getByRole("button", { name: "Publish approved invoice or receipt" })
      .click();
    await expect(
      staff.getByRole("heading", { name: `Invoice ${number}` }),
    ).toBeVisible();

    await page.goto(`/account/orders/${order}`);
    const download = page.getByRole("link", {
      name: `Download invoice ${number} PDF`,
    });
    await expect(download).toBeVisible();
    const href = (await download.getAttribute("href"))!;
    const response = await context.request.get(href);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("private, no-store");
    expect(response.headers()["content-disposition"]).toMatch(/^attachment;/);
    expect(await response.body()).toEqual(pdf);
    await identity(otherContext, "distributor");
    expect((await otherContext.request.get(href)).status()).toBe(404);
    expect(
      (await otherContext.request.get(href + "?view=staff")).status(),
    ).toBe(404);

    const row = staff
      .getByRole("article")
      .filter({ hasText: `Invoice ${number}` });
    await row.getByText("Withdraw customer access", { exact: true }).click();
    await row
      .getByLabel("Withdrawal approval reference")
      .fill("SYNTHETIC-CORRECTION");
    await row.getByRole("checkbox").check();
    await row.getByRole("button", { name: "Withdraw publication" }).click();
    await expect(
      row.getByText("Customer access withdrawn", { exact: false }),
    ).toBeVisible();
    expect((await context.request.get(href)).status()).toBe(404);
    expect(
      (await staffContext.request.get(href + "?view=staff")).status(),
    ).toBe(200);
  } finally {
    await Promise.all([staffContext.close(), otherContext.close()]);
  }
});
test("assistant hands health questions to support and refuses another account's order", async ({
  page,
  context,
}) => {
  await identity(context, "customer");
  await page.goto("/account/assistant");
  await page
    .getByLabel("Question", { exact: true })
    .filter({ visible: true })
    .fill("Will this cure cancer?");
  await page
    .getByLabel(/I agree to use the product assistant/)
    .filter({ visible: true })
    .check();
  await page
    .getByRole("button", { name: "Ask about products", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Assistant answer" }),
  ).toContainText("cannot give medical advice");
  await expect(
    page.getByRole("link", { name: "Talk to RIWAY support" }),
  ).toBeVisible();
  const response = await context.request.post("/api/assistant", {
    headers: { origin: new URL(page.url()).origin },
    data: { mode: "order", orderId: "99000000-0000-4000-8000-000000000099" },
  });
  expect(response.status()).toBe(404);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
});
test("library editor drafts; another reviewer publishes and withdraws the sharing page", async ({
  page,
  context,
  browser,
}) => {
  await identity(context, "editor");
  await page.goto("/admin/library");
  await page
    .getByText("Create a campaign asset", { exact: true })
    .filter({ visible: true })
    .click();
  const form = page
    .locator("form")
    .filter({ visible: true })
    .filter({ has: page.getByRole("button", { name: "Create draft asset" }) });
  const title = `Synthetic campaign ${test.info().project.name} ${Date.now()}`;
  await form
    .getByLabel("Title", { exact: true })
    .filter({ visible: true })
    .fill(title);
  await form
    .getByLabel("Approved source URL")
    .filter({ visible: true })
    .fill("/design/purtier-7th.png");
  await form.getByRole("button", { name: "Create draft asset" }).click();
  await expect(
    page
      .getByText(
        "New draft version saved. Another reviewer must approve it before sharing.",
      )
      .filter({ visible: true }),
  ).toBeVisible();
  const reviewerContext = await browser.newContext({
    viewport:
      test.info().project.name === "mobile"
        ? { width: 390, height: 844 }
        : { width: 1280, height: 900 },
  });
  await identity(reviewerContext, "reviewer");
  const reviewer = await reviewerContext.newPage();
  await reviewer.goto("/admin/library");
  const card = reviewer
    .locator("article")
    .filter({ visible: true })
    .filter({
      has: reviewer.getByRole("heading", { name: title, exact: true }),
    });
  await card
    .getByLabel("Approval / withdrawal reference")
    .filter({ visible: true })
    .fill("SYNTHETIC-REVIEW");
  await card
    .getByLabel(/I reviewed this exact version/)
    .filter({ visible: true })
    .check();
  await card.getByRole("button", { name: "Record review decision" }).click();
  await expect(
    card
      .getByText("Version published.", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await identity(context, "distributor");
  await page.goto("/distributor/library");
  // Three-letter language codes must survive native form validation as well
  // as the server query/schema checks (for example Filipino's `fil`).
  await page
    .getByLabel("Language code", { exact: true })
    .filter({ visible: true })
    .fill("fil");
  await page
    .getByRole("button", { name: "Search library", exact: true })
    .click();
  await expect(
    page
      .getByText("0 approved assets for PH", { exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await page
    .getByLabel("Language code", { exact: true })
    .filter({ visible: true })
    .fill("en");
  await page
    .getByRole("button", { name: "Search library", exact: true })
    .click();
  const live = page
    .locator("article")
    .filter({ visible: true })
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await live.getByRole("link", { name: "Open sharing page" }).click();
  await expect(page).toHaveURL(/\/materials\/[0-9a-f-]+\?market=PH$/);
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  const share = page.url();
  const publicContext = await browser.newContext();
  const publicPage = await publicContext.newPage();
  await publicPage.goto(share);
  await expect(
    publicPage.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await card
    .getByLabel("Approval / withdrawal reference")
    .filter({ visible: true })
    .fill("SYNTHETIC-WITHDRAW");
  await card
    .getByLabel(/I reviewed this exact version/)
    .filter({ visible: true })
    .check();
  await card
    .getByLabel("Withdraw currently shared version")
    .filter({ visible: true })
    .check();
  await card.getByRole("button", { name: "Record review decision" }).click();
  await expect(
    card
      .getByText("Asset withdrawn from the library and sharing page.")
      .filter({ visible: true }),
  ).toBeVisible();
  const result = await publicContext.request.get(share);
  const withdrawn = await result.text();
  expect([200, 404]).toContain(result.status());
  expect(withdrawn).toContain("This page could not be found.");
  expect(withdrawn).not.toContain(title);
  await publicPage.reload();
  await expect(
    publicPage.getByRole("heading", {
      name: "A different path awaits.",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    publicPage.getByRole("heading", { name: title, exact: true }),
  ).toHaveCount(0);
  await publicContext.close();
  await reviewerContext.close();
});
