import { describe, expect, it, vi } from "vitest";
import {
  isJevModel,
  jevModelForRoute,
  resolveTypeSafeClientOptions,
  TypeSafeClient,
  TypeSafeError,
} from "./client.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

describe("TypeSafeClient", () => {
  it("posts state, questions and the default model with a bearer header", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { answers: {}, model: "jev-1.13.0" }));
    const client = new TypeSafeClient({ apiKey: "sk-test", fetchImpl });
    const result = await client.systemOne({
      questions: { q: { criteria: { a: null }, type: "choice" } },
      state: { page: "x" },
    });
    expect(result.model).toBe("jev-1.13.0");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
    expect(JSON.parse(String(init.body))).toEqual({
      model: "jev-latest",
      questions: { q: { criteria: { a: null }, type: "choice" } },
      state: { page: "x" },
    });
  });

  it("lists models from either a bare array or a data envelope", async () => {
    const asArray = new TypeSafeClient({
      apiKey: "k",
      fetchImpl: vi.fn(async () => jsonResponse(200, [{ id: "jev-1.13.0" }])),
    });
    expect(await asArray.listModels()).toEqual([{ id: "jev-1.13.0" }]);
    const asEnvelope = new TypeSafeClient({
      apiKey: "k",
      fetchImpl: vi.fn(async () => jsonResponse(200, { data: [{ id: "jev-1.13.0" }] })),
    });
    expect(await asEnvelope.listModels()).toEqual([{ id: "jev-1.13.0" }]);
  });

  it("refuses an empty key up front", () => {
    expect(() => new TypeSafeClient({ apiKey: "  " })).toThrow(TypeSafeError);
  });
});

describe("resolveTypeSafeClientOptions", () => {
  it("prefers TypeSafe's own key and API, spelling the model its way", () => {
    expect(
      resolveTypeSafeClientOptions(
        { AI_GATEWAY_API_KEY: "vck", TYPESAFE_API_KEY: "ts" },
        "typesafe-ai/jev",
      ),
    ).toEqual({
      apiKey: "ts",
      baseUrl: "https://api.typesafe.ai",
      model: "jev-latest",
      route: "typesafe",
    });
  });

  it("falls back to the Vercel AI Gateway's TypeSafe route with the gateway key", () => {
    expect(resolveTypeSafeClientOptions({ AI_GATEWAY_API_KEY: "vck" }, "typesafe-ai/jev")).toEqual({
      apiKey: "vck",
      baseUrl: "https://ai-gateway.vercel.sh/typesafe",
      model: "typesafe-ai/jev",
      route: "vercel-gateway",
    });
  });

  it("carries a pinned release to either route and is null without a key", () => {
    expect(resolveTypeSafeClientOptions({ AI_GATEWAY_API_KEY: "vck" }, "jev-1.13.0")?.model).toBe(
      "typesafe-ai/jev-1.13.0",
    );
    expect(
      resolveTypeSafeClientOptions({ TYPESAFE_API_KEY: "ts" }, "typesafe:jev-1.13.0")?.model,
    ).toBe("jev-1.13.0");
    expect(resolveTypeSafeClientOptions({}, "typesafe-ai/jev")).toBeNull();
    expect(resolveTypeSafeClientOptions({ TYPESAFE_API_KEY: "  " }, "jev-latest")).toBeNull();
  });
});

describe("isJevModel", () => {
  it("tells Jev ids from LLM ids", () => {
    expect(isJevModel("typesafe-ai/jev")).toBe(true);
    expect(isJevModel("jev-latest")).toBe(true);
    expect(isJevModel("typesafe:jev-1.13.0")).toBe(true);
    expect(isJevModel("openai/gpt-oss-20b")).toBe(false);
    expect(isJevModel("jevons/model")).toBe(false);
  });
});

describe("jevModelForRoute", () => {
  it("maps the current-release alias between the two spellings", () => {
    expect(jevModelForRoute("jev-latest", "vercel-gateway")).toBe("typesafe-ai/jev");
    expect(jevModelForRoute("typesafe-ai/jev", "typesafe")).toBe("jev-latest");
  });
});
