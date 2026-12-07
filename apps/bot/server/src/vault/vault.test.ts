import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { VaultImported, VaultItem, VaultSecret, VaultView } from "@wizards-bot/protocol";
import { type TestHome, testHome } from "../test/fakes.ts";

const PASSWORD = "Correct-Horse-Battery-9";

describe("the Vault", () => {
  let t: TestHome;
  before(async () => {
    t = await testHome("Ada");
  });
  after(() => t.stop());

  const json = async <T>(path: string, init?: { method?: string; body?: unknown }) =>
    (await (await t.request(path, init)).json()) as T;

  test("keeps a login sealed, shows its user name and reveals it to the device, logged", async () => {
    const item = await json<VaultItem>("/v1/vault", {
      body: {
        kind: "login",
        label: "Reports",
        origin: "https://reports.example.com/login?x=1",
        username: "ada@example.com",
        password: PASSWORD,
      },
    });
    assert.equal(item.origin, "https://reports.example.com");
    assert.equal(item.detail, "ada@example.com");
    const stored = t.home.db.get<{ sealed: string; hint: string }>(
      "select sealed, hint from vault_item where id = ?",
      item.id,
    );
    assert.ok(stored && !stored.sealed.includes(PASSWORD) && !stored.sealed.includes("ada@"));
    assert.equal(stored?.hint, "ad•••");
    const secret = await json<VaultSecret>(`/v1/vault/${item.id}/reveal`, { method: "POST" });
    assert.equal(secret.password, PASSWORD);
    const view = await json<VaultView>("/v1/vault");
    assert.deepEqual(
      view.activity.map((a) => a.action),
      ["reveal", "create"],
    );
  });

  test("refuses a card number that is not one and an address with a password in it", async () => {
    const card = await t.request("/v1/vault", {
      body: {
        kind: "card",
        label: "Card",
        holder: "Ada",
        number: "4111 1111 1111 1112",
        expiry: "12/29",
      },
    });
    assert.equal(card.status, 400);
    const login = await t.request("/v1/vault", {
      body: {
        kind: "login",
        label: "X",
        origin: "https://a:b@example.com",
        username: "a",
        password: "b",
      },
    });
    assert.equal(login.status, 400);
  });

  test("imports a password manager's CSV and replaces a login of the same site and user", async () => {
    const csv = [
      "name,url,username,password",
      `Reports,https://reports.example.com,ada@example.com,new-${PASSWORD}`,
      "Shop,shop.example.com,ada,shop-pass",
    ].join("\n");
    const imported = await json<VaultImported>("/v1/vault/import", { body: { csv } });
    assert.deepEqual(imported, { added: 1, updated: 1, unreadable: 0, badKeys: 0 });
    const view = await json<VaultView>("/v1/vault");
    assert.deepEqual(
      view.items.map((i) => [i.label, i.origin]),
      [
        ["Reports", "https://reports.example.com"],
        ["Shop", "https://shop.example.com"],
      ],
    );
  });
});
