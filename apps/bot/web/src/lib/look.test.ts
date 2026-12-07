import { describe, expect, it } from "vitest";
import { lookFrom } from "./look";

describe("how the chat looks", () => {
  it("takes the plain value for one it does not know", () => {
    expect(lookFrom({ view: "bubbles", tools: "loud" })).toEqual({
      view: "bubbles",
      tools: "summary",
    });
  });
});
