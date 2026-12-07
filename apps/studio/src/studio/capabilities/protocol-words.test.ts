import {
  connectionOutcomes,
  rulesForSignIn,
  startConnectionRules,
} from "@engenty/wizards-shared/connectors";
import { describe, expect, it } from "vitest";

describe("a connection's rules by how it signs in", () => {
  it("offers „Mit Freigabe“ only where each person signs in", () => {
    expect(connectionOutcomes("person")).toEqual(["allow", "ask", "deny"]);
    expect(connectionOutcomes("space")).toEqual(["allow", "deny"]);
  });

  it("starts a change and a mail on „Mit Freigabe“ for a person, on „Nie“ as the space", () => {
    expect(startConnectionRules("person")).toEqual({
      read: "allow",
      write: "ask",
      destructive: "deny",
      send: "ask",
    });
    expect(startConnectionRules("space")).toEqual({
      read: "allow",
      write: "deny",
      destructive: "deny",
      send: "deny",
    });
  });

  it("keeps „Mit Freigabe“ as „Nie“ as the space, and every rule where each person signs in", () => {
    const rules = { read: "allow", write: "ask", destructive: "ask", send: "allow" } as const;
    expect(rulesForSignIn(rules, "person")).toEqual(rules);
    expect(rulesForSignIn(rules, "space")).toEqual({
      read: "allow",
      write: "deny",
      destructive: "deny",
      send: "allow",
    });
  });
});
