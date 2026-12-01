import { test, expect, type Page } from "@playwright/test";

test.skip(
  process.env.RIWAY_DISPOSABLE_BROWSER !== "1",
  "Requires the isolated component fixture; never contacts a transcription provider.",
);

type VoiceTest = {
  calls: number;
  stops: number;
  recorders: number;
  uploads: number;
  aborted: boolean;
  contentType: string;
  delayMicrophone: boolean;
  releaseMicrophone: () => void;
  releaseResponse: () => void;
};
async function setup(
  page: Page,
  delayMicrophone = false,
  format?: "audio/mp4" | "unsupported",
) {
  await page.addInitScript(
    ({ delayMicrophone, format }) => {
      const state = {
        calls: 0,
        stops: 0,
        recorders: 0,
        uploads: 0,
        aborted: false,
        contentType: "",
        delayMicrophone,
        releaseMicrophone: () => {},
        releaseResponse: () => {},
      };
      Object.assign(window, { voiceTest: state });
      const captured = { getTracks: () => [{ stop: () => state.stops++ }] };
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            state.calls++;
            if (state.delayMicrophone)
              await new Promise<void>((resolve) => {
                state.releaseMicrophone = resolve;
              });
            return captured;
          },
        },
      });
      class Recorder {
        static isTypeSupported(type: string) {
          return !format || format === type;
        }
        state = "inactive";
        ondataavailable?: (e: { data: Blob }) => void;
        onstop?: () => void;
        constructor() {
          state.recorders++;
        }
        start() {
          this.state = "recording";
        }
        stop() {
          this.state = "inactive";
          this.ondataavailable?.({
            data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])]),
          });
          queueMicrotask(() => this.onstop?.());
        }
      }
      Object.defineProperty(window, "MediaRecorder", {
        value: Recorder,
        configurable: true,
      });
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (String(input) !== "/api/assistant/voice")
          return originalFetch(input, init);
        state.uploads++;
        state.contentType =
          new Headers(init?.headers).get("content-type") ?? "";
        init?.signal?.addEventListener("abort", () => {
          state.aborted = true;
        });
        // Deliberately ignore cancellation in this fake transport to prove that a
        // late response cannot repopulate the question after consent is withdrawn.
        return new Promise((resolve) => {
          state.releaseResponse = () =>
            resolve(
              new Response(
                JSON.stringify({ text: "Late synthetic transcript" }),
                { headers: { "content-type": "application/json" } },
              ),
            );
        });
      };
    },
    { delayMicrophone, format },
  );
  await page.goto(
    `http://127.0.0.1:${process.env.RIWAY_ASSISTANT_FIXTURE_PORT ?? 4682}/fixture/assistant-voice`,
  );
  await page.getByLabel(/I agree to use the product assistant/).check();
  await page.getByLabel(/I consent to sending this recording/).check();
}
const metrics = (page: Page) =>
  page.evaluate(() => {
    const state = (window as unknown as { voiceTest: VoiceTest }).voiceTest;
    return {
      calls: state.calls,
      stops: state.stops,
      recorders: state.recorders,
      uploads: state.uploads,
      aborted: state.aborted,
    };
  });

test("withdrawing consent while microphone permission is pending discards the stream", async ({
  page,
}) => {
  await setup(page, true);
  await page.getByRole("button", { name: "Record question" }).click();
  await expect.poll(async () => (await metrics(page)).calls).toBe(1);
  await expect(
    page.getByRole("button", { name: "Record question" }),
  ).toBeDisabled();
  await page.getByLabel(/I agree to use the product assistant/).uncheck();
  await page.evaluate(() =>
    (
      window as unknown as { voiceTest: VoiceTest }
    ).voiceTest.releaseMicrophone(),
  );
  await expect.poll(async () => (await metrics(page)).stops).toBeGreaterThan(0);
  expect(await metrics(page)).toMatchObject({
    calls: 1,
    recorders: 0,
    uploads: 0,
  });
});

test("MP4 transcription stays separate until the visitor accepts the draft", async ({
  page,
}) => {
  await setup(page, false, "audio/mp4");
  await page.getByRole("button", { name: "Record question" }).click();
  await page.getByRole("button", { name: "Stop recording" }).click();
  const state = () =>
    page.evaluate(
      () =>
        (window as unknown as { voiceTest: VoiceTest }).voiceTest.contentType,
    );
  await expect.poll(state).toBe("audio/mp4");
  await page.evaluate(() =>
    (window as unknown as { voiceTest: VoiceTest }).voiceTest.releaseResponse(),
  );
  await expect(
    page.getByRole("textbox", { name: "Question", exact: true }),
  ).toHaveValue("");
  await expect(
    page.getByText("Late synthetic transcript", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Use transcription", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Question", exact: true }),
  ).toHaveValue("Late synthetic transcript");
});

test("unsupported recording formats leave text entry available", async ({
  page,
}) => {
  await setup(page, false, "unsupported");
  await page.getByRole("button", { name: "Record question" }).click();
  await expect(page.getByRole("status")).toHaveText(
    /Voice recording is unavailable/,
  );
  await expect(
    page.getByRole("textbox", { name: "Question", exact: true }),
  ).toBeEditable();
  expect((await metrics(page)).calls).toBe(0);
});

for (const label of [
  /I agree to use the product assistant/,
  /I consent to sending this recording/,
]) {
  test(`withdrawing ${label.source} stops active recording without upload`, async ({
    page,
  }) => {
    await setup(page);
    await page.getByRole("button", { name: "Record question" }).click();
    await expect(
      page.getByRole("button", { name: "Stop recording" }),
    ).toBeVisible();
    await page.getByLabel(label).uncheck();
    await expect(
      page.getByRole("button", { name: "Record question" }),
    ).toBeDisabled();
    await expect
      .poll(async () => (await metrics(page)).stops)
      .toBeGreaterThan(0);
    expect((await metrics(page)).uploads).toBe(0);
  });
}

test("withdrawing consent aborts transcription and ignores a late response", async ({
  page,
}) => {
  await setup(page);
  await page.getByRole("button", { name: "Record question" }).click();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect.poll(async () => (await metrics(page)).uploads).toBe(1);
  await page.getByLabel(/I agree to use the product assistant/).uncheck();
  await expect.poll(async () => (await metrics(page)).aborted).toBe(true);
  await page.evaluate(() =>
    (window as unknown as { voiceTest: VoiceTest }).voiceTest.releaseResponse(),
  );
  await expect(
    page.getByRole("textbox", { name: "Question", exact: true }),
  ).toHaveValue("");
  await expect(page.getByRole("status")).not.toContainText(
    "Review the transcription",
  );
});
