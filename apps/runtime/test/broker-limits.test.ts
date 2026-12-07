import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startConnectionRules } from "@engenty/wizards-shared/connectors";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

/**
 * A connection's limits (docs/plans/capabilities-next.md, 2b): calls per run and calls per day,
 * empty for none, for every caller. A call that would run takes its place by writing its line,
 * so of two calls at once only one gets the last place; the one past a limit is refused under a
 * name of its own, and the admins hear of it once. A guest's mails keep their own numbers. A
 * fixed step whose rule is „Mit Freigabe“ is warned of, not refused. HubSpot is played by a
 * stubbed connector that takes keys.
 */
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "wizards-limits-"));
process.env.APP_URL = "http://localhost:5181";

const calls: string[] = [];
/** What the stubbed actions do before they answer: a test holds a call open, or fails it. */
let during: (action: string) => Promise<void> = async () => {};

vi.mock("../src/engenty/connections-hubspot/connector", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/engenty/connections-hubspot/connector")>();
  const action = (id: string, group: "read" | "write" | "send", summary: string) => ({
    id,
    group,
    summary,
    description: summary,
    inputSchema: z.object({ email: z.string().optional(), to: z.string().optional() }),
    handler: async () => {
      calls.push(id);
      await during(id);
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
        action("send_mail", "send", "Send a mail"),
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
let access: typeof import("../src/services/access");
let wizards: typeof import("../src/services/wizards");
let space: string;
let wizardId: string;

const TENANT = "tenant-limits";
const inTenant = <T>(fn: () => Promise<T>) => client.withTenant(TENANT, fn);

const admin = { kind: "admin" as const, id: "user-a" };
const member = { kind: "person" as const, id: "user-m" };
const guest = { kind: "guest" as const, id: "visitor-1" };
const goose = { kind: "goose" as const, id: "user-a", admin: true };
const fixedStep = { kind: "step" as const, id: "save", for: member };

/** The wizard: a page that collects the guest's address, an AI step, a fixed step, the result. */
const definitionWith = (connection: string) => ({
  version: 1,
  title: "Leads",
  description: "Leads into HubSpot",
  avatar: "dome",
  connections: [{ id: "crm", spaceConnection: connection, actions: ["list_contacts"] }],
  steps: [
    { id: "start", type: "form", title: "You", fields: [{ id: "email", kind: "email", label: "Mail" }] },
    { id: "read", type: "agent", title: "Read", instructions: "Read.", connections: ["crm"] },
    {
      id: "save",
      type: "tool",
      title: "Save",
      call: { connection: "crm", action: "create_contact", input: { email: "{{email}}" } },
    },
    { id: "done", type: "result", title: "Done", deliverables: [] },
  ],
});

async function runRow(id: string, who: "member" | "guest" = "member", connection = "none") {
  await inTenant(() =>
    client.db.insert(client.schema.run).values({
      id,
      wizardId,
      tenantId: TENANT,
      definition: definitionWith(connection) as never,
      files: [],
      grant: null,
      version: null,
      mode: "live",
      ...(who === "member" ? { userId: "user-m" } : { visitorId: "visitor-1" }),
      status: "running",
      cursor: "read",
      state: { values: { email: "kundin@example.com" }, outputs: {}, history: [], notes: {} },
    }),
  );
}

const inRun = (runId: string, extra: { guest?: boolean; stepId?: string } = {}) => ({
  runId,
  stepId: "read",
  wizardId,
  spaceId: space,
  mode: "live" as const,
  guest: false,
  ...extra,
});

async function logOf(connectionId: string) {
  return inTenant(() =>
    client.db.query.brokerLog.findMany({
      where: (t, { eq }) => eq(t.connectionId, connectionId),
      orderBy: (t, { asc }) => [asc(t.at), asc(t.id)],
    }),
  );
}

/** The lines a limit refused; lines of one millisecond come in no order, so by what they are. */
const refusedBy = async (connectionId: string, result: "calls_per_run" | "calls_per_day") =>
  (await logOf(connectionId)).filter((l) => l.result === result);

/** A connection of the space that signs in as the space, open to everyone, every rule „Erlaubt“. */
async function spaceConnection(name: string, rules: Record<string, string> = {}) {
  const row = await inTenant(() =>
    service.createSpaceConnection("user-a", space, {
      connectorId: "hubspot",
      name,
      signIn: "space",
      audience: "all",
      rules: { read: "allow", write: "allow", destructive: "deny", send: "allow", ...rules } as never,
      actions: [],
    }),
  );
  await inTenant(() =>
    service.signInWithCredentials(row.id, { as: "space" }, { access_token: "pat-secret-5" }),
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

type Limits = { callsPerRun?: number | null; callsPerDay?: number | null };
const setLimits = (id: string, limits: Limits) =>
  inTenant(() => service.updateSpaceConnection("user-a", id, limits));

type Held = Awaited<ReturnType<typeof held>>;
type Caller = { who: Parameters<typeof broker.brokerCall>[0]["who"]; where: object; action?: string };

const call = (connection: Held, { who, where, action = "list_contacts" }: Caller, input: object = {}) =>
  inTenant(() =>
    broker.brokerCall({ who, where, connection, action: { id: action }, input, ctx: { confirmed: true } }),
  );

/** Every kind of caller the broker knows, but a plugin's own job (it has a connection of its own). */
const callers = (): Record<string, Caller> => ({
  "an admin's chat": { who: admin, where: { chatId: "chat-a", spaceId: space }, action: "create_contact" },
  "a member's chat": { who: member, where: { chatId: "chat-m", spaceId: space } },
  Goose: { who: goose, where: { spaceId: space } },
  "a guest's run": { who: guest, where: inRun("run-guest", { guest: true }) },
  "an AI step": { who: member, where: inRun("run-m") },
  "a fixed step": { who: fixedStep, where: inRun("run-m", { stepId: "save" }), action: "create_contact" },
});

type App = Hono<{ Variables: { user: { id: string; role: string; tenantId: string } } }>;

/** The studio's routes as a signed-in person of the organization with this role. */
async function appAs(role: "owner" | "member"): Promise<App> {
  const { connectionRoutes } = await import("../src/routes/connections");
  const { ServiceError } = await import("../src/services/errors");
  const user = { id: role === "owner" ? "user-a" : "user-m", role, tenantId: TENANT };
  return new Hono<{ Variables: { user: typeof user } }>()
    .onError((err, c) =>
      err instanceof ServiceError
        ? c.json(err.toJSON(), err.status)
        : c.json({ error: String(err) }, err instanceof z.ZodError ? 400 : 500),
    )
    .use("*", async (c, next) => {
      c.set("user", user);
      await client.withTenant(TENANT, () => access.asRole(role, next));
    })
    .route("/api/studio", connectionRoutes as never);
}

const viewOf = async (app: App, id: string) => {
  const listed = await app.fetch(new Request(`http://localhost/api/studio/spaces/${space}/connections`));
  return (await listed.json()).connections.find((c: { id: string }) => c.id === id);
};

beforeAll(async () => {
  client = await import("../src/db/client");
  await client.migrateControlDb();
  await client.openTenantDb(TENANT);
  broker = await import("../src/broker/index");
  service = await import("../src/connectors/space-connections");
  access = await import("../src/services/access");
  wizards = await import("../src/services/wizards");
  const spaces = await import("../src/services/spaces");
  space = (await inTenant(() => spaces.createSpace("user-a", "Vertrieb"))).id;
  wizardId = (
    await inTenant(() =>
      wizards.createWizard("user-a", { definition: definitionWith("none"), spaceId: space }),
    )
  ).id;
  await runRow("run-m");
  await runRow("run-guest", "guest");
}, 60_000);

describe("a connection's limits", () => {
  it("starts with none: empty, and every caller's calls run as before", async () => {
    const id = await spaceConnection("Ohne Grenzen");
    expect((await held(id)).row).toMatchObject({ callsPerRun: null, callsPerDay: null });
    const connection = await held(id);
    for (let round = 0; round < 3; round++) {
      for (const [name, caller] of Object.entries(callers())) {
        expect((await call(connection, caller)).ok, name).toBe(true);
      }
    }
    // One line per call, written once, at its end.
    const lines = await logOf(id);
    expect(lines).toHaveLength(18);
    expect(lines.every((l) => l.result === "ok")).toBe(true);
    // The callers hold the row as it was before any call: still only the first call is a first use.
    expect(lines.filter((l) => l.criticalKind === "first_use")).toHaveLength(1);
    expect(await viewOf(await appAs("owner"), id)).toMatchObject({
      callsPerRun: null,
      callsPerDay: null,
      callsToday: 18,
    });
  });

  it("gives a place only to a call that reaches the service: a failed one took it, a refused one did not", async () => {
    const id = await spaceConnection("Nur was läuft", { write: "deny", send: "deny" });
    await setLimits(id, { callsPerDay: 3 });
    const connection = await held(id);
    const chat = { who: member, where: { chatId: "chat-m", spaceId: space } };
    // „Nie“ and an action the connector has not: no place.
    expect(await call(connection, { ...chat, action: "send_mail" })).toMatchObject({ refused: "denied" });
    expect(
      await inTenant(() =>
        broker.brokerCall({ ...chat, connection, action: { id: "create_contact" }, input: {} }),
      ),
    ).toMatchObject({ refused: "denied" });
    expect(await call(connection, { ...chat, action: "no_such_action" })).toMatchObject({
      refused: "no_action",
    });
    expect((await viewOf(await appAs("owner"), id)).callsToday).toBe(0);

    // The service failed: the call reached it, so its place is taken, and its line says how it ended.
    during = async () => {
      throw new TypeError("HubSpot is down");
    };
    await expect(call(connection, chat)).rejects.toThrow("HubSpot is down");
    during = async () => {};
    expect((await logOf(id)).at(-1)).toMatchObject({ outcome: "allow", result: "TypeError" });
    expect((await call(connection, chat)).ok).toBe(true);
    // The next one takes the last place.
    expect((await call(connection, chat)).ok).toBe(true);
    expect(await call(connection, chat)).toMatchObject({ refused: "calls_per_day" });
    expect((await viewOf(await appAs("owner"), id)).callsToday).toBe(3);
  });

  it("lets one of two calls at once take the last place", async () => {
    const id = await spaceConnection("Zugleich");
    await setLimits(id, { callsPerDay: 3, callsPerRun: 3 });
    const connection = await held(id);
    const caller = { who: member, where: inRun("run-m") };
    expect((await call(connection, caller)).ok).toBe(true);
    expect((await call(connection, caller)).ok).toBe(true);

    // Five calls race for the one place left, and the one that gets it is held open meanwhile.
    calls.length = 0;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let seen: Awaited<ReturnType<typeof logOf>> = [];
    during = async () => {
      // The call under way has its line already: that is how it holds the place.
      seen = await logOf(id);
      await gate;
    };
    const racing = Array.from({ length: 5 }, () => call(connection, caller));
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
    release();
    const answers = await Promise.all(racing);
    during = async () => {};

    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.filter((a) => !a.ok && a.refused === "calls_per_run")).toHaveLength(4);
    expect(calls).toHaveLength(1);
    expect(seen.filter((l) => l.result === null)).toHaveLength(1);
    // Its end filled the line in: nothing stays open, and the three calls are three lines.
    const lines = (await logOf(id)).filter((l) => l.actionId !== "change_rules");
    expect(lines.filter((l) => l.result === "ok")).toHaveLength(3);
    expect(lines.filter((l) => l.result === null)).toHaveLength(0);
    expect(lines.filter((l) => l.result === "calls_per_run")).toHaveLength(4);
    expect(lines.filter((l) => l.critical && l.criticalKind === "limit_reached").length).toBeGreaterThan(0);
  });

  it("hears of a connection's first use on the line that took its place", async () => {
    const id = await spaceConnection("Erste Nutzung");
    await setLimits(id, { callsPerDay: 10 });
    const heard: string[] = [];
    const stop = broker.onCritical((row) => heard.push(`${row.criticalKind}:${row.result}`));
    const connection = await held(id);
    expect((await call(connection, callers().Goose)).ok).toBe(true);
    expect((await call(connection, callers().Goose)).ok).toBe(true);
    stop();
    expect(heard).toEqual(["first_use:ok"]);
    expect((await logOf(id)).filter((l) => l.criticalKind === "first_use")).toHaveLength(1);
  });

  it("keeps a guest's mails at their own numbers, beside the connection's", async () => {
    const id = await spaceConnection("Post");
    const connection = await held(id);
    const mail = (runId: string) =>
      call(
        connection,
        // A guest's run sends as the space from its fixed step only.
        {
          who: { kind: "step", id: "save", for: guest },
          where: inRun(runId, { guest: true, stepId: "save" }),
          action: "send_mail",
        },
        { to: "kundin@example.com" },
      );
    // No limit on the connection: three mails per run, as before, and the fourth is the run's.
    await runRow("run-g1", "guest");
    for (let i = 0; i < 3; i++) {
      expect((await mail("run-g1")).ok).toBe(true);
    }
    expect(await mail("run-g1")).toMatchObject({ ok: false, refused: "run_limit" });
    // The wizard's mails per day, as before.
    await inTenant(() =>
      client.db
        .update(client.schema.wizard)
        .set({ dailyMailLimit: 3 })
        .where(eq(client.schema.wizard.id, wizardId)),
    );
    await runRow("run-g2", "guest");
    expect(await mail("run-g2")).toMatchObject({ ok: false, refused: "day_limit" });
    await inTenant(() =>
      client.db
        .update(client.schema.wizard)
        .set({ dailyMailLimit: 50 })
        .where(eq(client.schema.wizard.id, wizardId)),
    );
    // A wide limit on the connection changes none of it; a narrow one comes on top, under its own name.
    await setLimits(id, { callsPerRun: 100, callsPerDay: 100 });
    expect((await mail("run-g2")).ok).toBe(true);
    expect((await mail("run-g2")).ok).toBe(true);
    expect((await mail("run-g2")).ok).toBe(true);
    expect(await mail("run-g2")).toMatchObject({ ok: false, refused: "run_limit" });
    await setLimits(id, { callsPerRun: 1 });
    await runRow("run-g3", "guest");
    expect((await mail("run-g3")).ok).toBe(true);
    expect(await mail("run-g3")).toMatchObject({ ok: false, refused: "calls_per_run" });
    for (const line of [...(await refusedBy(id, "calls_per_run")), ...(await logOf(id)).filter((l) => l.result === "run_limit")]) {
      expect(line).toMatchObject({ outcome: "deny", critical: true, criticalKind: "limit_reached" });
    }
  });

  it("decides what is critical in one place: a limit rings once", () => {
    const of = (result: string, limitHeard = false) =>
      broker.criticalOf(
        { whoKind: "person", kind: "read", outcome: "deny", result, connectionId: "c", actionId: "a", rule: "limits.day" },
        { limitHeard },
      );
    expect(of("calls_per_run")).toBe("limit_reached");
    expect(of("calls_per_day")).toBe("limit_reached");
    expect(of("calls_per_run", true)).toBeNull();
    expect(of("calls_per_day", true)).toBeNull();
    // A guest's mails ring each time, as they did.
    expect(of("run_limit", true)).toBe("limit_reached");
  });
});

describe("the editor's warning for a fixed step", () => {
  const warningsOf = (connection: string, edit: (def: ReturnType<typeof definitionWith>) => void = () => {}) => {
    const def = definitionWith(connection);
    edit(def);
    return inTenant(() => wizards.stepWarnings(space, def as never));
  };

  it("warns where the rule is „Nie“, and reads the rule as it is now", async () => {
    // A new connection that signs in as the space starts with Ändern and Senden on „Nie“.
    const row = await inTenant(() =>
      service.createSpaceConnection("user-a", space, {
        connectorId: "hubspot",
        name: "CRM",
        signIn: "space",
        rules: startConnectionRules("space"),
        actions: [],
      }),
    );
    expect(await warningsOf(row.id)).toEqual([
      {
        stepId: "save",
        kind: "rule_never",
        connection: { id: row.id, name: "CRM" },
        action: { id: "create_contact", kind: "write" },
      },
    ]);
    // A read is allowed; a send is not.
    expect(
      await warningsOf(row.id, (def) => {
        def.steps[2].call = { connection: "crm", action: "list_contacts", input: {} } as never;
      }),
    ).toEqual([]);
    expect(
      await warningsOf(row.id, (def) => {
        def.steps[2].call = { connection: "crm", action: "send_mail", input: {} } as never;
      }),
    ).toMatchObject([{ stepId: "save", action: { id: "send_mail", kind: "send" } }]);

    await inTenant(() =>
      service.updateSpaceConnection("user-a", row.id, {
        rules: { read: "allow", write: "allow", destructive: "deny", send: "deny" },
      }),
    );
    expect(await warningsOf(row.id)).toEqual([]);
    // Back on „Nie“ it warns again.
    await inTenant(() =>
      service.updateSpaceConnection("user-a", row.id, {
        rules: { read: "allow", write: "deny", destructive: "deny", send: "deny" },
      }),
    );
    expect(await warningsOf(row.id)).toMatchObject([{ stepId: "save", kind: "rule_never" }]);
  });

  it("never warns for a wizard's own connection, and is no issue: the draft saves and publishes", async () => {
    expect(
      await warningsOf("none", (def) => {
        def.connections = [{ id: "crm", connector: "hubspot" } as never];
      }),
    ).toEqual([]);

    const row = await inTenant(() =>
      service.createSpaceConnection("user-a", space, {
        connectorId: "hubspot",
        name: "Bestellungen",
        signIn: "space",
        rules: startConnectionRules("space"),
        actions: [],
      }),
    );
    const made = await inTenant(() =>
      wizards.createWizard("user-a", { definition: definitionWith(row.id), spaceId: space }),
    );
    const written = await inTenant(() =>
      wizards.writeDraft("user-a", made.id, { definition: definitionWith(row.id), baseRevision: 0 }),
    );
    expect(written.issues).toEqual([]);
    expect(written.warnings).toMatchObject([{ stepId: "save", connection: { name: "Bestellungen" } }]);
    const state = await inTenant(async () =>
      wizards.wizardState(await wizards.ownedWizard("user-a", made.id)),
    );
    expect(state.issues).toEqual([]);
    expect(state.warnings).toHaveLength(1);
    await expect(inTenant(() => wizards.publishWizard("user-a", made.id))).resolves.toBeTruthy();
  });
});
