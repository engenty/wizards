import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Accounts a plugin connects for a space (`server.connections`): the sign-in page, the shared
 * OAuth callback finishing it in the right tenant, the kept connection, and what calling it
 * refuses. The provider is played by a stubbed `fetch`.
 */
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "wizards-plugin-connections-"));
process.env.APP_URL = "http://localhost:5181";
process.env.GOOGLE_OAUTH_CLIENT_ID = "client-id";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "client-secret";

let client: typeof import("../src/db/client");
let space: string;

const TENANT = "tenant-c";
const inTenant = <T>(fn: () => Promise<T>) => client.withTenant(TENANT, fn);

beforeAll(async () => {
  client = await import("../src/db/client");
  await client.migrateControlDb();
  await client.openTenantDb(TENANT);
  const spaces = await import("../src/services/spaces");
  space = (await inTenant(() => spaces.createSpace("user-c", "Kalender"))).id;
}, 60_000);

describe("each person signing in on a computer of one's own", () => {
  it("is set up whatever a plan's switch says: there is no plan", async () => {
    const features = await import("../src/features");
    const service = await import("../src/connectors/space-connections");
    features.writeFeature("personSignIn", false);
    try {
      expect(features.feature("personSignIn")).toBe(false);
      expect(await service.personSignInAllowed()).toBe(true);
      const row = await inTenant(() =>
        service.createSpaceConnection("user-c", space, {
          connectorId: "hubspot",
          name: "Mein HubSpot",
          signIn: "person",
          audience: "members",
          rules: { read: "allow", write: "ask", destructive: "deny", send: "ask" },
          actions: [],
        }),
      );
      expect(row.signIn).toBe("person");
      await inTenant(() => service.removeSpaceConnection("user-c", row.id));
    } finally {
      features.writeFeature("personSignIn", null);
    }
  });
});
