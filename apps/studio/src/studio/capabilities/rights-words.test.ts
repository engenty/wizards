import {
  RWX_ASK_KINDS,
  RWX_ASKED,
  type RWX_ORIGINS,
  RWX_PERMS,
  type RwxPerm,
  type RwxResourceKind,
  type RwxSubjectKind,
} from "@engenty/wizards-shared/rwx";
import { describe, expect, it } from "vitest";
import { originLink, RIGHTS } from "./rights-words";

describe("the rights a group has", () => {
  it("are a row for every permission a role is asked about on the enforced kinds", () => {
    const rows = RIGHTS.map((r) => `${r.kind}:${r.perm}`).sort();
    const asked = RWX_ASK_KINDS.flatMap((kind: RwxResourceKind) =>
      RWX_PERMS.filter((perm: RwxPerm) =>
        (RWX_ASKED[kind][perm] ?? []).includes("role" as RwxSubjectKind),
      ).map((perm) => `${kind}:${perm}`),
    ).sort();
    expect(rows).toEqual(asked);
  });
});

describe("where „Dort ändern“ leads", () => {
  it("to the page's dialog in Wissen, the mount in Dateien, the clients' switch; nowhere for Rechte's own", () => {
    const of = (origin: (typeof RWX_ORIGINS)[number], resourceKind: RwxResourceKind) =>
      originLink({ origin, resourceKind, resourceId: "x1" });
    expect(of("folder", "page")).toBe("/space/knowledge?show=p:x1&audience=1");
    expect(of("mount", "mount")).toBe("/space/files?show=m:x1");
    expect(of("clients", "document")).toBe("/space/knowledge?show=f:x1");
    expect(of("clients", "table")).toBe("/space/knowledge?show=t:x1");
    expect(of("clients", "wizard")).toBe("/space/clients");
    expect(of("rights", "page")).toBeNull();
    expect(of("start", "page")).toBeNull();
  });
});
