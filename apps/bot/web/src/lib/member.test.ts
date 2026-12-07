import { describe, expect, it } from "vitest";
import { runsHome } from "./member";

const device = (role?: "owner" | "admin" | "member" | "client") => ({
  person: role ? { id: "usr_1", name: "Ben", role } : undefined,
});

describe("who runs the home", () => {
  it("is the one person of a home that names nobody", () => {
    expect(runsHome(device())).toBe(true);
    expect(runsHome(undefined)).toBe(true);
  });

  it("is a team's owners and admins, not its members and clients", () => {
    expect(runsHome(device("owner"))).toBe(true);
    expect(runsHome(device("admin"))).toBe(true);
    expect(runsHome(device("member"))).toBe(false);
    expect(runsHome(device("client"))).toBe(false);
  });
});
