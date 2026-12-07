import { CONNECTION_LIMITS } from "@engenty/wizards-shared/connectors";
import { describe, expect, it } from "vitest";
import { readLimit } from "./connection-words";

describe("a connection's limits in words", () => {
  it("reads an empty field as no limit, a whole number from 1 as one, and nothing else", () => {
    expect(readLimit("")).toBeNull();
    expect(readLimit("  ")).toBeNull();
    expect(readLimit("30")).toBe(30);
    expect(readLimit(" 500 ")).toBe(500);
    expect(readLimit(String(CONNECTION_LIMITS.calls))).toBe(CONNECTION_LIMITS.calls);
    for (const wrong of ["0", "-1", "1.5", "1,5", "zehn", String(CONNECTION_LIMITS.calls + 1)]) {
      expect(readLimit(wrong), wrong).toBeUndefined();
    }
  });
});
