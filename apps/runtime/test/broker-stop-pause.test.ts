import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

/**
 * A stop that holds, and a connection that pauses (docs/plans/capabilities-next.md, 2a). Stopping
 * a run is the revoke: every path of the broker refuses a run that was stopped, is done or
 * failed, whatever the connection. A paused connection is refused for every caller, a plugin's
 * own job among them, at the call: a step that read its row before the pause is stopped at its
 * next call. HubSpot is played by a stubbed connector that takes keys.
 */
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "wizards-stop-pause-"));
process.env.APP_URL = "http://localhost:5181";

const calls: { action: string; token: string }[] = [];

vi.mock("../src/engenty/connections-hubspot/connector", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/engenty/connections-hubspot/connector")>();
  const action = (id: string, group: "read" | "write", summary: string) => ({
    id,
    group,
    summary,
    description: summary,
    inputSchema: z.object({ email: z.string().optional() }),
    handler: async (_input: unknown, ctx: { accessToken: string }) => {
      calls.push({ action: id, token: ctx.accessToken });
      return { done: id };
    },
  });
  return {
    ...mod,
    hubspotConnector: {
      ...mod.hubspotConnector,
      auth: {
        kind: "api_key",
        apiKey: {
          fields: [{ key: "access_token", label: "Token", secret: true }],
          verify: async () => ({ label: "HubSpot" }),
        },
      },
      actions: [
        action("list_contacts", "read", "List contacts"),
        action("create_contact", "write", "Create a contact"),
      ],
    },
  };
});

// An organization with roles: the Manage-App says who is who.
vi.mock("../src/manage.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/manage.js")>()),
  managed: true,
  tenantInfo: async () => ({ limits: { build: true }, plan: { id: "pro", name: "Pro" }, features: {} }),
  tenantMembers: async () => ({
    members: [
      { userId: "user-a", role: "owner", name: "Anna" },
      { userId: "user-m", role: "member", name: "Max" },
    ],
  }),
}));

let client: typeof import("../src/db/client");
let broker: typeof import("../src/broker/index");
let service: typeof import("../src/connectors/space-connections");
let plugins: typeof import("../src/connectors/plugin-connections");
let access: typeof import("../src/services/access");
let space: string;
let wizardId: string;

const TENANT = "tenant-stop";
const inTenant = <T>(fn: () => Promise<T>) => client.withTenant(TENANT, fn);
const TOKEN = "pat-secret-4";

const admin = { kind: "admin" as const, id: "user-a" };
const member = { kind: "person" as const, id: "user-m" };
const guest = { kind: "guest" as const, id: "visitor-1" };
const goose = { kind: "goose" as const, id: "user-a", admin: true };

const definition = {
  version: 1,
  title: "Leads",
  description: "Leads into HubSpot",
  avatar: "dome",
  connections: [{ id: "hub", connector: "hubspot" }],
  steps: [
    { id: "start", type: "form", title: "You", fields: [{ id: "email", kind: "email", label: "Mail" }] },
    {
      id: "sync",
      type: "agent",
      title: "Sync",
      instructions: "Sync.",
      tools: ["http"],
      hosts: ["api.example.com"],
      connections: ["hub"],
    },
    { id: "done", type: "result", title: "Done", deliverables: [] },
  ],
};

/** The member's store: what holds the wizard's own HubSpot sign-in and the browser's kept ones. */
const store = { wizardId: "", holder: "u:user-m" };

type Status = "running" | "waiting_input" | "sleeping" | "done" | "failed" | "cancelled";

async function runRow(id: string, status: Status, who: "member" | "guest" = "member") {
  await inTenant(() =>
    client.db.insert(client.schema.run).values({
      id,
      wizardId,
      tenantId: TENANT,
      definition: definition as never,
      files: [],
      grant: null,
      version: null,
      mode: "live",
      ...(who === "member" ? { userId: "user-m" } : { visitorId: "visitor-1" }),
      status,
      cursor: "sync",
      state: { values: {}, outputs: {}, history: [], notes: {} },
    }),
  );
}

const whereOf = (runId: string, extra: { share?: boolean; guest?: boolean } = {}) => ({
  runId,
  stepId: "sync",
  wizardId,
  spaceId: space,
  mode: "live" as const,
  guest: false,
  ...extra,
});

async function logOf(connectionId: string, runId?: string) {
  const rows = await inTenant(() =>
    client.db.query.brokerLog.findMany({
      where: (t, { eq }) => eq(t.connectionId, connectionId),
      orderBy: (t, { asc }) => [asc(t.at), asc(t.id)],
    }),
  );
  return runId ? rows.filter((r) => r.runId === runId) : rows;
}

/** A connection of the space that signs in as the space, open to everyone, signed in. */
async function spaceConnection(name: string) {
  const row = await inTenant(() =>
    service.createSpaceConnection("user-a", space, {
      connectorId: "hubspot",
      name,
      signIn: "space",
      audience: "all",
      rules: { read: "allow", write: "allow", destructive: "deny", send: "allow" },
      actions: [],
    }),
  );
  await inTenant(() =>
    service.signInWithCredentials(row.id, { as: "space" }, { access_token: TOKEN }),
  );
  return row.id;
}

/** The connection as a step or a chat turn holds it: its row as it is now, and its connector. */
async function held(id: string) {
  return inTenant(async () => {
    const row = await service.spaceConnectionById(id);
    return { kind: "space_connection" as const, row, connector: await service.connectorOfRow(row) };
  });
}

beforeAll(async () => {
  client = await import("../src/db/client");
  await client.migrateControlDb();
  await client.openTenantDb(TENANT);
  broker = await import("../src/broker/index");
  service = await import("../src/connectors/space-connections");
  plugins = await import("../src/connectors/plugin-connections");
  access = await import("../src/services/access");
  const spaces = await import("../src/services/spaces");
  const wizards = await import("../src/services/wizards");
  space = (await inTenant(() => spaces.createSpace("user-a", "Vertrieb"))).id;
  wizardId = (await inTenant(() => wizards.createWizard("user-a", { definition, spaceId: space })))
    .id;
  store.wizardId = wizardId;
  const { keepAccount } = await import("../src/connectors/index");
  await inTenant(() =>
    keepAccount(store, "hub", "hubspot", "HubSpot", {
      accessToken: JSON.stringify({ access_token: TOKEN }),
      refreshToken: null,
      expiresAt: null,
      scopes: [],
    }),
  );
}, 60_000);

describe("a stop that holds", () => {
  let connectionId = "";

  beforeAll(async () => {
    connectionId = await spaceConnection("Kunden");
  });

  /** One call through each of the broker's four paths, as a step of this run. */
  async function fourPaths(runId: string, extra: { share?: boolean } = {}) {
    const where = whereOf(runId, extra);
    const handlers = {
      host: vi.fn(async () => ({ status: 200 })),
      send: vi.fn(async () => "sent"),
      secret: vi.fn(async (kept: unknown) => (kept ? "signed in" : "signed out")),
    };
    const ofSpace = await held(connectionId);
    const out = await inTenant(async () => ({
      // A connection of the space, and the wizard's own: the grant binds only the second.
      space: await broker.brokerCall({
        who: member,
        where,
        connection: ofSpace,
        action: { id: "list_contacts" },
        input: {},
      }),
      own: await broker.brokerCall({
        who: member,
        where,
        connection: { kind: "store_secret", def: definition.connections[0], scope: store, spaceId: space },
        action: { id: "list_contacts" },
        input: {},
      }),
      host: await broker.brokerHost({
        who: member,
        where,
        url: new URL("https://api.example.com/v1/prices?key=1"),
        method: "GET",
        handler: handlers.host,
      }),
      send: await broker.brokerSend({
        who: member,
        where,
        recipients: ["kundin@example.com"],
        input: { to: "kundin@example.com", subject: "Hallo" },
        handler: handlers.send,
      }),
      secret: await broker.brokerSecret({
        who: member,
        where,
        scope: store,
        slot: "browser",
        handler: handlers.secret,
      }),
    }));
    return { out, handlers };
  }

  it("leaves a run under way as it was: running, waiting for input, sleeping", async () => {
    for (const status of ["running", "waiting_input", "sleeping"] as const) {
      const id = `run-${status}`;
      await runRow(id, status);
      calls.length = 0;
      const { out, handlers } = await fourPaths(id);
      expect(out.space.ok, status).toBe(true);
      expect(out.own.ok, status).toBe(true);
      expect(out.host).toEqual({ ok: true, result: { status: 200 } });
      expect(out.send).toEqual({ ok: true, result: "sent" });
      expect(out.secret).toEqual({ ok: true, result: "signed out" });
      expect(calls.map((c) => c.action)).toEqual(["list_contacts", "list_contacts"]);
      expect(handlers.host).toHaveBeenCalledTimes(1);
      expect((await logOf(connectionId, id)).at(-1)).toMatchObject({ outcome: "allow", result: "ok" });
    }
  });
});

describe("a connection that pauses", () => {
  type App = { fetch: (req: Request) => Response | Promise<Response> };
  const url = (path: string) => `http://localhost:5181/api/studio${path}`;
  let id = "";
  let ofPlugin = "";

  /** The studio's routes as a signed-in person of the organization with this role. */
  async function appAs(role: "owner" | "member"): Promise<App> {
    const { connectionRoutes } = await import("../src/routes/connections");
    const { brokerRoutes } = await import("../src/routes/broker");
    const { ServiceError } = await import("../src/services/errors");
    const user = { id: role === "owner" ? "user-a" : "user-m", role, tenantId: TENANT };
    return new Hono<{ Variables: { user: typeof user } }>()
      .onError((err, c) =>
        err instanceof ServiceError ? c.json(err.toJSON(), err.status) : c.json({ error: String(err) }, 500),
      )
      .use("*", async (c, next) => {
        c.set("user", user);
        await client.withTenant(TENANT, () => access.asRole(role, next));
      })
      .route("/api/studio", connectionRoutes as never)
      .route("/api/studio", brokerRoutes as never);
  }
  const post = (app: App, path: string) => app.fetch(new Request(url(path), { method: "POST" }));

  const shop = () => plugins.pluginConnections("shop");

  /** Every caller the broker knows, each with a call that runs while nothing pauses. */
  const callers = () => [
    { name: "a guest's run", who: guest, where: whereOf("run-guest", { guest: true }), action: "list_contacts" },
    { name: "a member's run", who: member, where: whereOf("run-running"), action: "list_contacts" },
    {
      name: "a member's fixed step",
      who: { kind: "step" as const, id: "sync", for: member },
      where: whereOf("run-running"),
      action: "create_contact",
    },
    { name: "an admin's chat", who: admin, where: { chatId: "chat-a", spaceId: space }, action: "create_contact" },
    { name: "Goose", who: goose, where: { spaceId: space }, action: "list_contacts" },
  ];

  const callAll = async (connection: Awaited<ReturnType<typeof held>>) => {
    const answers: Record<string, Awaited<ReturnType<typeof broker.brokerCall>>> = {};
    for (const { name, who, where, action } of callers()) {
      answers[name] = await inTenant(() =>
        broker.brokerCall({ who, where, connection, action: { id: action }, input: {}, ctx: { confirmed: true } }),
      );
    }
    return answers;
  };

  beforeAll(async () => {
    id = await spaceConnection("Bestellungen");
    await runRow("run-guest", "running", "guest");
    ofPlugin = (
      await inTenant(() =>
        shop().connect({
          space,
          connector: "hubspot",
          actions: ["list_contacts", "create_contact"],
          credentials: { access_token: TOKEN },
        }),
      )
    ).id;
  });

  it("is for the admins to pause and resume: a member is refused", async () => {
    const memberApp = await appAs("member");
    expect((await post(memberApp, `/connections/${id}/pause`)).status).toBe(403);
    expect((await post(memberApp, `/connections/${id}/resume`)).status).toBe(403);
    await expect(
      inTenant(() => access.asRole("member", () => service.pauseSpaceConnection("user-m", id, true))),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect((await held(id)).row.pausedAt).toBeNull();
    expect(await logOf(id)).toEqual([]);
  });

  it("runs for every caller while nothing pauses", async () => {
    calls.length = 0;
    const answers = await callAll(await held(id));
    for (const [name, out] of Object.entries(answers)) {
      expect(out.ok, name).toBe(true);
    }
    await inTenant(() => shop().call(ofPlugin, "create_contact", { email: "job@b.at" }));
    expect(calls).toHaveLength(6);
  });

  it("is gone for a step that still holds it once the connection was removed", async () => {
    const gone = await spaceConnection("Alt");
    const before = await held(gone);
    await inTenant(() => service.removeSpaceConnection("user-a", gone));
    calls.length = 0;
    const out = await inTenant(() =>
      broker.brokerCall({
        who: member,
        where: whereOf("run-running"),
        connection: before,
        action: { id: "list_contacts" },
        input: {},
      }),
    );
    expect(out).toMatchObject({ ok: false, refused: "not_connected" });
    expect(calls).toEqual([]);
  });
});
