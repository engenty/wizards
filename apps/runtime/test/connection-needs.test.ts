import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WizardDefinition } from "@engenty/wizards-shared/definition";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The check before a run reads connections (docs/plans/run-connections.md, steps 4 and 6): a
// connection whose connectors can't connect on this install says so, with what the server's
// owner sets, and one none of whose connectors connects keeps the run from starting.
const dir = mkdtempSync(join(tmpdir(), "wizards-connection-needs-"));
process.env.DATA_DIR = dir;
process.env.APP_URL = "http://localhost:5181";
process.env.LOCAL_ACCESS_KEY = "test-key";
process.env.MARKETPLACE_URL = "off";
process.env.AI_GATEWAY_API_KEY = "";
process.env.OPENAI_API_KEY = "";
process.env.ANTHROPIC_API_KEY = "";
process.env.RUNTIME_ROLE = "web";
delete process.env.FEATURES;

/** The connectors that connect on this install, by id; the rest lack their OAuth client. */
const connectable = new Set<string>();
vi.mock("../src/connectors/builtin.js", async (original) => ({
  ...(await original<typeof import("../src/connectors/builtin.js")>()),
  usable: async (c: { id: string }) => connectable.has(c.id),
}));
vi.mock("../src/manage.js", async (original) => ({
  ...(await original<typeof import("../src/manage.js")>()),
  managed: true,
  tenantInfo: async (id: string) => ({ id, status: "active", limits: {} }),
}));

let client: typeof import("../src/db/client");
let requirements: typeof import("../src/engine/requirements");

const T = "tenant-connection-needs";
const SPACE = "space-1";

/** The wish "Connect my Gmail and show me the most important mails": a page that connects, a step that reads. */
const mailWizard = (connection: object): WizardDefinition =>
  ({
    version: 1,
    title: "Wichtige Mails",
    description: "",
    connections: [{ id: "inbox", title: "Gmail", ...connection }],
    steps: [
      {
        id: "connect",
        type: "form",
        title: "Gmail verbinden",
        fields: [{ id: "account", kind: "connection", label: "Postfach", connection: "inbox" }],
      },
      { id: "done", type: "result", title: "Fertig", deliverables: [] },
    ],
  }) as unknown as WizardDefinition;

const inTenant = <R>(fn: () => Promise<R>) => client.withTenant(T, fn);

beforeAll(async () => {
  client = await import("../src/db/client");
  await client.migrateControlDb();
  await client.openTenantDb(T);
  await client.controlDb
    .insert(client.control.tenant)
    .values({ id: T, status: "active" } as never)
    .onConflictDoNothing()
    .catch(() => undefined);
  requirements = await import("../src/engine/requirements");
  await inTenant(() =>
    client.db.insert(client.schema.space).values({ id: SPACE, tenantId: T, name: "Space" } as never),
  );
}, 120_000);

beforeEach(() => {
  connectable.clear();
});

describe("connections before a run", () => {
  it("says nothing where every connector connects, nor of a connection of the space", async () => {
    connectable.add("imap").add("mail-gmail").add("mail-outlook");
    const def = mailWizard({ kind: "mail" });
    expect(await inTenant(() => requirements.missingConnectionsSaid(def, SPACE))).toEqual([]);
    connectable.clear();
    const space = mailWizard({ spaceConnection: "conn-1" });
    expect(await inTenant(() => requirements.missingConnectionsSaid(space, SPACE))).toEqual([]);
  });
});
