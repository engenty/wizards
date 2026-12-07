import { afterEach, describe, expect, it, vi } from "vitest";
import { consentAsk, withConsent } from "./consent";

const send = async () => {
  const { api } = await import("./api");
  return api.post<{ message: { id: string } }>("/v1/conversations/cnv_1/messages", {
    text: "My dentist is on Friday.",
  });
};

describe("the yes before a message goes", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("leaves any other refusal as it is", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ error: "invalid", message: "No." }), { status: 400 }),
    );
    await expect(withConsent(send)).rejects.toThrow("No.");
    expect(consentAsk()).toBeNull();
  });
});
