import { beforeEach, describe, it, expect, vi } from "vitest";
const f = vi.hoisted(() => ({
  session: vi.fn(),
  choose: vi.fn(),
  config: vi.fn(),
  market: vi.fn(),
  catalogue: vi.fn(),
  transcribe: vi.fn(),
}));
vi.mock("@/lib/data", () => ({
  session: f.session,
  currentMarket: f.market,
  catalogue: f.catalogue,
}));
vi.mock("@/services/approved-content-assistant", () => ({
  chooseApprovedSources: f.choose,
  assistantConfiguration: f.config,
  transcribeAssistantAudio: f.transcribe,
}));
import { POST } from "@/app/api/assistant/route";
import { POST as voice } from "@/app/api/assistant/voice/route";
import { GET as exportData } from "@/app/api/account/export/route";
const id = "70000000-0000-4000-8000-000000000001";
const user = "70000000-0000-4000-8000-000000000002";
const req = (body: unknown, origin = "https://riway.example.invalid") =>
  new Request("https://riway.example.invalid/api/assistant", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
let query: {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
};
let rpc: ReturnType<typeof vi.fn>;
let result: { data?: unknown; error: unknown };
beforeEach(() => {
  vi.clearAllMocks();
  query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: { id, status: "paid", payment_status: "paid" },
      error: null,
    }),
  };
  result = { data: [], error: null };
  rpc = vi.fn(() =>
    Object.assign(Promise.resolve(result), { abortSignal: async () => result }),
  );
  f.session.mockResolvedValue({
    user: { id: user },
    client: { from: vi.fn(() => query), rpc },
  });
  f.config.mockReturnValue({ enabled: true });
  f.market.mockResolvedValue("PH");
});
describe("assistant HTTP authorization", () => {
  it("prepares only a uniquely matched, approved market item without calling a provider", async () => {
    const product = {
      id,
      name: "Synthetic qualifying goods",
      slug: "synthetic-qualifying-goods",
      status: "published",
    };
    const offer = {
      product_id: id,
      market: "PH",
      currency: "PHP",
      retail_minor: 100,
      regulatory_approved: true,
      approval_reference: "TEST",
      max_quantity: 3,
    };
    f.catalogue.mockResolvedValue({ products: [product], offers: [offer] });
    f.config.mockReturnValue({ enabled: false });
    const ask = async (question: string) =>
      (await POST(req({ mode: "knowledge", consent: true, question }))).json();
    expect(
      (
        await ask(
          "Add one Synthetic qualifying goods to my bag and take me to checkout.",
        )
      ).shopping,
    ).toEqual({
      kind: "add",
      productId: id,
      quantity: 1,
      name: product.name,
      limit: 3,
      checkout: true,
    });
    expect(
      (await ask("add two of synthetic-qualifying-goods to my cart")).shopping,
    ).toMatchObject({
      kind: "add",
      quantity: 2,
      checkout: false,
    });
    expect((await ask("Checkout")).shopping).toEqual({ kind: "checkout" });
    expect(
      (await ask("Order 4 Synthetic qualifying goods")).shopping,
    ).toBeUndefined();
    expect((await ask("Order Synthetic qualifying")).shopping).toBeUndefined();
    f.catalogue.mockResolvedValue({
      products: [product, { ...product, id: user }],
      offers: [offer],
    });
    expect(
      (await ask("Order Synthetic qualifying goods")).shopping,
    ).toBeUndefined();
    f.catalogue.mockResolvedValue({
      products: [product],
      offers: [{ ...offer, market: "MY" }],
    });
    expect(
      (await ask("Order Synthetic qualifying goods")).shopping,
    ).toBeUndefined();
    expect(f.choose).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("requires same origin, bounded input, consent and authentication", async () => {
    expect(
      (await POST(req({ mode: "order", orderId: id }, "https://evil.invalid")))
        .status,
    ).toBe(403);
    expect(
      (await POST(req({ mode: "knowledge", question: "package label" })))
        .status,
    ).toBe(400);
    expect(
      (
        await POST(
          req({ mode: "knowledge", question: "a".repeat(5000), consent: true }),
        )
      ).status,
    ).toBe(413);
    f.session.mockResolvedValue({ user: null });
    expect((await POST(req({ mode: "order", orderId: id }))).status).toBe(401);
  });
  it("uses the local corpus without a provider call and refuses false citation URLs", async () => {
    f.config.mockReturnValue({ enabled: false, sandbox: true });
    result.data = [
      {
        id,
        title: "Synthetic package label",
        text: "Packaging facts for testing.",
        url: `/reference/${id}`,
        approvedAt: "2026-12-01",
        locale: "en",
      },
    ];
    const query = {
      mode: "knowledge",
      question: "package label",
      consent: true,
    };
    const answer = await (await POST(req(query))).json();
    expect(answer.message).toContain("synthetic sandbox");
    expect(answer.sources[0].url).toBe(`/reference/${id}`);
    expect(f.choose).not.toHaveBeenCalled();
    result.data = [
      { ...(result.data as object[])[0], url: "//example.invalid" },
    ];
    expect((await POST(req(query))).status).toBe(503);
  });
  it("supports MP4 audio uploads and refuses unconsented or mismatched recordings", async () => {
    f.config.mockReturnValue({ enabled: true, voice: true });
    f.transcribe.mockResolvedValue("Synthetic transcript");
    const bytes = new Uint8Array([
      0, 0, 0, 16, 102, 116, 121, 112, 109, 112, 52, 50, 0, 0, 0, 0,
    ]);
    const recording = (type = "audio/mp4", consent = "yes") =>
      new Request("https://riway.example.invalid/api/assistant/voice", {
        method: "POST",
        body: bytes,
        headers: {
          origin: "https://riway.example.invalid",
          "content-type": type,
          "x-riway-voice-consent": consent,
        },
      });
    expect((await voice(recording("audio/mp4", "no"))).status).toBe(400);
    expect((await voice(recording("audio/webm"))).status).toBe(400);
    expect(f.transcribe).not.toHaveBeenCalled();
    expect(await (await voice(recording())).json()).toEqual({
      text: "Synthetic transcript",
    });
    expect(f.transcribe.mock.calls[0][0]).toMatchObject({
      name: "question.mp4",
      type: "audio/mp4",
    });
  });
  it("checks order ownership independently and never calls the AI provider for orders", async () => {
    const r = await POST(req({ mode: "order", orderId: id }));
    expect(r.status).toBe(200);
    expect(query.eq).toHaveBeenCalledWith("user_id", user);
    expect(f.choose).not.toHaveBeenCalled();
    query.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect((await POST(req({ mode: "order", orderId: id }))).status).toBe(404);
  });
  it("hands medical questions and unmatched content to support without an AI answer", async () => {
    const r = await POST(
      req({
        mode: "knowledge",
        question: "Will this cure cancer?",
        consent: true,
      }),
    );
    expect(r.status).toBe(200);
    expect((await r.json()).sources).toEqual([]);
    expect(f.choose).not.toHaveBeenCalled();
    const unmatched = await POST(
      req({ mode: "knowledge", question: "unmatched query", consent: true }),
    );
    expect((await unmatched.json()).handoff).toBe("/support");
    expect(f.choose).not.toHaveBeenCalled();
  });
  it("exports only the current account and refuses a mismatched subject response", async () => {
    rpc.mockResolvedValue({ data: { subjectId: user }, error: null });
    const r = await exportData();
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("content-disposition")).toContain("attachment");
    expect(rpc).toHaveBeenCalledWith("export_my_data");
    rpc.mockResolvedValue({ data: { subjectId: id }, error: null });
    expect((await exportData()).status).toBe(503);
  });
});
