import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { Agent, Event } from "@wizards-bot/protocol";
import { createServer } from "./server.ts";
import { type TestHome, testHome, textOf } from "./test/fakes.ts";

describe("a home", () => {
  let t: TestHome;
  before(async () => {
    t = await testHome("Ada");
  });
  after(() => t.stop());

  test("says who it is without a token and refuses the rest", async () => {
    const info = (await (await fetch(`${t.url}/v1/home`)).json()) as {
      name: string;
      handle: string;
      hosted: boolean;
    };
    assert.equal(info.name, "Ada");
    // On a person's own computer: no operator's imprint or terms on its pages.
    assert.equal(info.hosted, false);
    assert.match(info.handle, /^ada@127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(`${t.url}/v1/agents`)).status, 401);
  });

  test("pairs a device with a code that works once", async () => {
    const code = t.home.store.newPairingCode();
    const pair = () =>
      fetch(`${t.url}/v1/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, name: "Phone", kind: "phone" }),
      });
    const first = await pair();
    assert.equal(first.status, 200);
    const { token } = (await first.json()) as { token: string };
    assert.equal((await t.request("/v1/agents", { token })).status, 200);
    assert.equal((await pair()).status, 401);
  });

  test("an agent carries its newest line and what is unread, and says so when either changes", async () => {
    const events: Event[] = [];
    const stop = t.home.events.subscribe((stored) => events.push(stored.event));
    t.model.script.push({ text: "It is   sunny\nin Graz." });
    await t.say("Weather?");
    const listed = async () => {
      const { agents } = (await (await t.request("/v1/agents")).json()) as { agents: Agent[] };
      return agents[0] as Agent;
    };
    const unreadAgent = await listed();
    assert.equal(unreadAgent.preview, "It is sunny in Graz.");
    assert.equal(unreadAgent.unread, 1);
    assert.ok(Date.parse(unreadAgent.updatedAt) > 0);

    events.length = 0;
    await t.request(`/v1/conversations/${unreadAgent.conversationId}/read`, { method: "POST" });
    stop();
    assert.equal((await listed()).unread, 0);
    const told = events.filter((event) => event.type === "agent.updated");
    assert.equal(told.length, 1);
    assert.equal(told[0]?.agent.unread, 0);
  });

  test("a document is written beside the chat and a stale edit is a conflict", async () => {
    t.model.script.push(
      { calls: [{ name: "document_write", arguments: { title: "Packing", content: "- socks" } }] },
      { text: "The list is beside the chat." },
    );
    const reply = await t.say("Write a packing list");
    const part = reply.parts.find((candidate) => candidate.type === "document");
    assert.equal(part?.title, "Packing");
    const id = part?.documentId as string;
    const saved = await t.request(`/v1/documents/${id}`, {
      method: "PUT",
      body: { content: "- socks\n- book", baseVersion: 1 },
    });
    assert.equal(((await saved.json()) as { version: number }).version, 2);
    const stale = await t.request(`/v1/documents/${id}`, {
      method: "PUT",
      body: { content: "x", baseVersion: 1 },
    });
    assert.equal(stale.status, 409);
    assert.equal(
      ((await stale.json()) as { document: { content: string } }).document.content,
      "- socks\n- book",
    );
  });

  test("a secret typed into a card reaches the home and no one else", async () => {
    t.model.script.push(
      {
        calls: [
          { name: "gateway_add", arguments: { provider: "openrouter", models: ["some/model"] } },
        ],
      },
      { text: "The card is there." },
    );
    await t.say("Add OpenRouter");
    const card = t.item();
    assert.equal(card.kind, "secret");
    t.model.script.push({ text: "OpenRouter is set up." });
    await t.answer(card.id, "save", { key: "sk-very-secret" });
    assert.equal(t.home.store.card(card.id)?.answer?.values?.key, "•••");
    assert.equal(t.home.secrets.get("gateway.openrouter"), "sk-very-secret");
    const everything = JSON.stringify(t.model.requests);
    assert.ok(!everything.includes("sk-very-secret"));
    assert.ok(t.home.models.candidates().includes("openrouter:some/model"));
    // From now on what the phone writes reaches OpenRouter only after the person said yes.
    const main = t.home.store.mainAgent().conversationId;
    const asked = await t.request(`/v1/conversations/${main}/messages`, {
      body: { text: "Hi" },
    });
    assert.equal(asked.status, 409);
    const agreed = await t.request("/v1/consent", { body: { services: ["openrouter"] } });
    assert.equal(agreed.status, 200);
  });

  test("the same message sent twice is stored and answered once", async () => {
    t.model.script.push({ text: "Once." });
    const conversationId = t.home.store.mainAgent().conversationId;
    const send = () =>
      t.request(`/v1/conversations/${conversationId}/messages`, {
        body: { text: "Ping", clientId: "c-1" },
      });
    const [first, second] = await Promise.all([send(), send()]);
    const ids = await Promise.all(
      [first, second].map(
        async (r) => ((await r.json()) as { message: { id: string } }).message.id,
      ),
    );
    assert.equal(ids[0], ids[1]);
    const asked = t.model.requests.length;
    await t.home.turns.idle();
    const texts = t.home.store.messages(conversationId, { limit: 4 }).messages.map(textOf);
    assert.equal(texts.filter((text) => text === "Ping").length, 1);
    assert.equal(t.model.requests.length - asked <= 1, true);
    assert.equal(textOf(t.last()), "Once.");
  });

  test("what a phone wrote by itself is part of the conversation afterwards", async () => {
    const conversationId = t.home.store.mainAgent().conversationId;
    const sent = await t.request(`/v1/conversations/${conversationId}/import`, {
      body: {
        messages: [
          {
            role: "you",
            text: "Note: the cat is called Miso",
            createdAt: new Date().toISOString(),
            clientId: "imp-1",
          },
          {
            role: "agent",
            text: "Noted, Miso.",
            createdAt: new Date().toISOString(),
            clientId: "imp-2",
            model: "apple:on-device",
          },
        ],
      },
    });
    assert.equal(((await sent.json()) as { messages: unknown[] }).messages.length, 2);
    t.model.script.push({ text: "Miso." });
    await t.say("What is the cat called?");
    const read = (t.model.requests.at(-1)?.messages ?? []).map(
      (message) => `${message.role}:${message.content}`,
    );
    assert.ok(read.includes("user:Note: the cat is called Miso"));
    assert.ok(read.includes("assistant:Noted, Miso."));
  });
});

describe("a turn", () => {
  test("goes to the next model when the first one does not answer", async () => {
    const t = await testHome("Ada");
    try {
      t.home.models.setGateway(
        { id: "custom", label: "Gone", baseUrl: "http://127.0.0.1:9/v1", models: ["x"] },
        "key",
      );
      t.home.models.setOrder(["custom:x"]);
      assert.deepEqual(t.home.models.candidates(), ["custom:x", "ollama:fake:1"]);
      await t.request("/v1/consent", { body: { services: ["custom"] } });
      t.model.script.push({ text: "Here." });
      const reply = await t.say("Anyone?");
      assert.equal(reply.state, "done");
      assert.equal(textOf(reply), "Here.");
      assert.equal(reply.model, "ollama:fake:1");
    } finally {
      t.stop();
    }
  });
});

describe("the web app", () => {
  test("is served from its built folder, with a policy for its page, and nothing else from disk", async () => {
    const webDir = mkdtempSync(join(tmpdir(), "wizards-bot-web-"));
    mkdirSync(join(webDir, "assets"));
    writeFileSync(
      join(webDir, "index.html"),
      '<!doctype html><script>go()</script><script type="module" src="/assets/app-1.js"></script>',
    );
    writeFileSync(join(webDir, "assets", "app-1.js"), "export {};");
    writeFileSync(join(webDir, "icon.svg"), "<svg/>");
    writeFileSync(join(webDir, "notes.txt"), "not for a browser");
    const t = await testHome("Ada");
    const app = createServer(t.home, { webDir });
    try {
      const page = await app.request("/");
      assert.equal(page.status, 200);
      assert.match(page.headers.get("content-type") ?? "", /text\/html/);
      const policy = page.headers.get("content-security-policy") ?? "";
      assert.match(policy, /default-src 'self'/);
      assert.match(policy, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
      assert.match(policy, /connect-src 'self'/);
      const script = await app.request("/assets/app-1.js");
      assert.equal(script.status, 200);
      assert.match(script.headers.get("cache-control") ?? "", /immutable/);
      assert.equal((await app.request("/icon.svg")).status, 200);
      assert.equal((await app.request("/assets/nope.js")).status, 404);
      assert.equal((await app.request("/assets/..%2Fnotes.txt")).status, 404);
      assert.equal((await app.request("/notes.txt")).status, 404);
      assert.equal((await app.request("/assets/..%2F..%2F..%2Fetc%2Fpasswd")).status, 404);
    } finally {
      t.stop();
    }
  });
});
