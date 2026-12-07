import { DEFAULT_AVATAR } from "@wizards-bot/avatar";
import { describe, expect, it } from "vitest";
import { cssColor, sameAvatar } from "./avatar";

describe("cssColor", () => {
  it("writes a palette colour with all six digits", () => {
    expect(cssColor(0xe0531b)).toBe("#e0531b");
    expect(cssColor(0x00a0ff)).toBe("#00a0ff");
  });
});

describe("sameAvatar", () => {
  it("is true for the same traits, whatever order they were written in", () => {
    const { shoes, skin, ...rest } = DEFAULT_AVATAR;
    expect(sameAvatar(DEFAULT_AVATAR, { shoes, ...rest, skin })).toBe(true);
  });

  it("is false once one trait differs, also a colour inside a trait", () => {
    expect(sameAvatar(DEFAULT_AVATAR, { ...DEFAULT_AVATAR, beard: "full" })).toBe(false);
    expect(
      sameAvatar(DEFAULT_AVATAR, { ...DEFAULT_AVATAR, top: { style: "tee", color: "teal" } }),
    ).toBe(false);
    expect(
      sameAvatar(DEFAULT_AVATAR, { ...DEFAULT_AVATAR, shoes: { style: "boots", color: "white" } }),
    ).toBe(false);
  });
});
