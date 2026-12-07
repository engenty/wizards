import type { StepWarning } from "@engenty/wizards-shared/connectors";
import { describe, expect, it } from "vitest";
import { warningLink } from "./step-warnings";

const warning = (kind: "write" | "send", name = "Team-Slack"): StepWarning => ({
  stepId: "notify",
  kind: "rule_never",
  connection: { id: "c/1 2", name },
  action: { id: kind === "send" ? "post_message" : "update_message", kind },
});

describe("the editor's warning for a fixed step", () => {
  it("leads to the connection's page", () => {
    expect(warningLink(warning("send"))).toBe("/capabilities/connectors?show=c%2F1%202");
  });
});
