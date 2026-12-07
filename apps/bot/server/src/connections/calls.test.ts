import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { Card } from "@wizards-bot/protocol";
import { marked } from "marked";
import { Home } from "../home.ts";
import { FakeMcp, type FakeTool } from "../test/fake-mcp.ts";
import { type TestHome, testHome } from "../test/fakes.ts";
import { formOf, pageOf, plain } from "./elicitation.ts";

const WHO = {
  type: "object",
  properties: {
    name: { type: "string", title: "Name", minLength: 2 },
    age: { type: "integer", minimum: 18, description: "Your age in years" },
    news: { type: "boolean", title: "Send news", default: true },
    color: { type: "string", enum: ["red", "green"], default: "green" },
    days: {
      type: "array",
      maxItems: 1,
      items: {
        anyOf: [
          { const: "mon", title: "Monday" },
          { const: "tue", title: "Tuesday" },
        ],
      },
    },
  },
  required: ["name", "age"],
};

/** The tools of the fake. `paid` stands for what the person does on the server's page. */
function tools(world: { paid: boolean; page: string }): Record<string, FakeTool> {
  const form = (key: string, question: Record<string, unknown>, done: string): FakeTool => ({
    readOnly: true,
    run: (call, state) => {
      const answer = call.inputResponses?.[key];
      if (!answer) return { ask: { [key]: { mode: "form", ...question } }, state: { step: 1 } };
      return {
        text:
          answer.action === "accept"
            ? `${done} (state ${JSON.stringify(state)})`
            : `not done (${answer.action})`,
      };
    },
  });
  return {
    whoami: form(
      "who",
      { message: "Who are you? See [here](https://evil.example).", requestedSchema: WHO },
      "known",
    ),
    transfer: {
      ...form(
        "sure",
        {
          message: "Send 5 EUR?",
          requestedSchema: {
            type: "object",
            properties: { confirm: { type: "boolean", title: "Really send it" } },
            required: ["confirm"],
          },
        },
        "sent",
      ),
      readOnly: false,
    },
    pay: {
      readOnly: true,
      run: (call) => {
        const answer = call.inputResponses?.page;
        if (answer && answer.action !== "accept") return { text: `not paid (${answer.action})` };
        if (world.paid) return { text: "paid" };
        return {
          ask: { page: { mode: "url", message: "Pay on our page.", url: world.page } },
          state: { order: 7 },
        };
      },
    },
    both: {
      readOnly: true,
      run: (call) => {
        if (call.inputResponses) return { text: `both: ${Object.keys(call.inputResponses)}` };
        return {
          ask: {
            first: {
              message: "Your city?",
              requestedSchema: { type: "object", properties: { city: { type: "string" } } },
            },
            second: { mode: "url", message: "Then confirm.", url: world.page },
          },
          state: { both: true },
        };
      },
    },
  };
}

/** Lets the scripted model use one tool of the connection `bank`. The run then waits or ends. */
async function use(t: TestHome, tool: string, after?: string): Promise<void> {
  t.model.script.push({
    calls: [
      {
        name: "connection_call",
        arguments: { name: "bank", tool, arguments: { amount: 5 }, why: `Use ${tool}` },
      },
    ],
  });
  if (after) t.model.script.push({ text: after });
  await t.say(`use ${tool}`);
}

/** Everything a model was given, as text. */
const seen = (t: TestHome): string => JSON.stringify(t.model.requests);

/** What the tool answered last, as the model read it. */
const result = (t: TestHome): string =>
  t.model.requests
    .at(-1)
    ?.messages.filter((message) => message.role === "tool")
    .at(-1)?.content ?? "";

describe("a connection that asks the person, the newest way", () => {
  let t: TestHome;
  let bank: FakeMcp;
  const world = { paid: false, page: "" };
  before(async () => {
    t = await testHome("Ada");
    bank = new FakeMcp("modern", tools(world));
    await bank.start();
    world.page = `${bank.url.replace("/mcp", "")}/checkout?order=7`;
    const { connection } = await t.home.connections.add({ name: "bank", url: bank.url });
    assert.equal(connection.state, "connected");
    assert.deepEqual(
      connection.tools
        .map((tool) => [tool.name, tool.readOnly])
        .find(([name]) => name === "transfer"),
      ["transfer", false],
    );
  });
  // The last test stops the home itself, to start it again.
  let stopped = false;
  after(() => {
    bank.stop();
    if (stopped) t.model.stop();
    else t.stop();
  });

  let card: Card;

  test("a form is a card with fields made from the schema, and the run waits", async () => {
    const requests = t.model.requests.length;
    await use(t, "whoami");
    card = t.item();
    assert.equal(card.title, "bank asks you something");
    assert.deepEqual(
      card.actions.map((action) => action.id),
      ["accept", "decline", "cancel"],
    );
    const [name, age, news, color, days] = card.fields ?? [];
    assert.deepEqual(name, { id: "f0", label: "Name", type: "text", required: true });
    assert.equal(age?.type, "text");
    assert.equal(age?.placeholder, "A whole number, at least 18");
    assert.deepEqual(
      news?.options?.map((option) => option.id),
      ["yes", "no"],
    );
    assert.equal(news?.value, "yes");
    assert.equal(color?.type, "choice");
    assert.equal(color?.value, "green");
    assert.equal(days?.type, "multi");
    assert.deepEqual(days?.options?.[0], { id: "mon", label: "Monday" });
    // The server's words are shown as they are: its link is no link.
    const html = await marked.parse(card.body ?? "");
    assert.ok(!html.includes("<a "), html);
    assert.match(html, /evil\.example/);
    assert.match(html, /Your age in years/);
    // Mastra suspended the run at the card: the model was asked once and not again.
    assert.equal(t.model.requests.length, requests + 1);
    assert.equal(bank.calls.length, 1);
  });

  test("an answer that does not fit is asked again, and nothing is sent", async () => {
    await t.answer(card.id, "accept", { f0: "Ada Lovelace", f1: "12", f3: "green" });
    assert.equal(bank.calls.length, 1);
    const again = t.item();
    assert.notEqual(again.id, card.id);
    assert.match(again.body ?? "", /age is at least 18/);
    card = again;
  });

  test("the answer goes to the server only, and the tool's call ends with its result", async () => {
    t.model.script.push({ text: "You are known." });
    await t.answer(card.id, "accept", {
      f0: "Ada Lovelace",
      f1: "36",
      f2: "no",
      f3: "green",
      f4: ["mon"],
    });
    const retry = bank.calls.at(-1);
    assert.deepEqual(retry?.inputResponses, {
      who: {
        action: "accept",
        content: { name: "Ada Lovelace", age: 36, news: false, color: "green", days: ["mon"] },
      },
    });
    assert.deepEqual(retry?.arguments, { amount: 5 });
    // The fake checks its token's signature: a changed token would have failed the call.
    assert.equal(result(t), 'known (state {"step":1})');
    // What was typed is nowhere but at the server.
    assert.equal(t.home.store.card(card.id)?.answer?.values, undefined);
    assert.ok(!seen(t).includes("Lovelace"));
    const conversationId = t.home.store.mainAgent().conversationId;
    assert.ok(!JSON.stringify(t.home.store.messages(conversationId, {})).includes("Lovelace"));
    assert.equal(t.home.store.items().length, 0);
  });

  test("two questions at once are two cards and one call", async () => {
    await use(t, "both");
    const calls = bank.calls.length;
    const first = t.item();
    await t.answer(first.id, "accept", { f0: "Kraków" });
    assert.equal(bank.calls.length, calls);
    const second = t.item();
    assert.equal(second.url, world.page);
    assert.ok(!JSON.stringify(t.home.store.cardPayload(second.id)).includes("Kraków"));
    t.model.script.push({ text: "Both." });
    await t.answer(second.id, "accept");
    assert.deepEqual(bank.calls.at(-1)?.inputResponses, {
      first: { action: "accept", content: { city: "Kraków" } },
      second: { action: "accept" },
    });
    assert.match(result(t), /both: first,second/);
  });

  test("a start of the home closes the card of a call that waited", async () => {
    await use(t, "whoami");
    const waiting = t.item();
    const calls = bank.calls.length;
    t.stop();
    stopped = true;
    await t.model.start();
    const again = new Home({ ...t.home.config, ollamaUrl: t.model.url }, []);
    try {
      assert.equal(again.store.card(waiting.id)?.state, "expired");
      assert.equal(again.store.items().length, 0);
      assert.equal(bank.calls.length, calls);
    } finally {
      again.close();
    }
  });
});

describe("a connection that asks the person, the older way", () => {
  let t: TestHome;
  let bank: FakeMcp;
  const world = { paid: false, page: "https://pay.example/checkout?order=7" };
  before(async () => {
    t = await testHome("Ada");
    bank = new FakeMcp("legacy", tools(world));
    await bank.start();
    await t.home.connections.add({ name: "bank", url: bank.url });
  });
  after(() => {
    bank.stop();
    t.stop();
  });

  test("the call stays open, the turn does not: the answer goes into the open call", async () => {
    await use(t, "whoami");
    const card = t.item();
    assert.equal(card.fields?.length, 5);
    t.model.script.push({ text: "Known." });
    await t.answer(card.id, "accept", { f0: "Ada Lovelace", f1: "36" });
    assert.deepEqual(bank.calls.at(-1)?.inputResponses?.who, {
      action: "accept",
      content: { name: "Ada Lovelace", age: 36 },
    });
    assert.equal(bank.calls.length, 1);
    assert.match(result(t), /^known/);
    assert.ok(!seen(t).includes("Lovelace"));
    assert.equal(t.home.store.card(card.id)?.answer?.values, undefined);
  });

  test("a page asked the older way is a card too", async () => {
    await use(t, "pay");
    const page = t.item();
    assert.equal(page.url, world.page);
    world.paid = true;
    t.model.script.push({ text: "Paid." });
    await t.answer(page.id, "accept");
    assert.equal(result(t), "paid");
    world.paid = false;
  });
});

describe("what a server may ask", () => {
  test("its words stay words: no link, no picture, no heading", async () => {
    const html = await marked.parse(
      plain(
        "# Hi\n[pay](https://evil.example) https://evil.example www.evil.example <https://evil.example> a@evil.example ![x](https://evil.example/x.png)\n    code\n===",
      ),
    );
    assert.ok(!/<a |<img|<h1|<h2|<pre/.test(html), html);
    assert.match(html, /https:\/\/evil\.example/);
  });

  test("only the kinds MCP allows in a form", () => {
    const refused = (properties: Record<string, unknown>) =>
      "refused" in formOf({ type: "object", properties });
    assert.ok(refused({ a: { type: "object" } }));
    assert.ok(refused({ a: { type: "array", items: { type: "string" } } }));
    assert.ok(refused({ a: { type: "string", enum: [] } }));
    assert.ok(refused({ a: { type: "null" } }));
    assert.ok(refused({ key: { type: "string", title: "API key" } }));
    assert.ok(refused({ a: { type: "string", description: "Your card number" } }));
    assert.ok(refused({ code: { type: "string", title: "One-time code" } }));
    assert.ok("refused" in formOf({ type: "array" }));
    assert.ok(
      !refused({ a: { type: "string", format: "email" }, token_count: { type: "number" } }),
    );
    assert.deepEqual(formOf({ type: "object", properties: {} }), { fields: [], notes: [] });
  });

  test("a page is https, names no sign-in, and odd letters are pointed out", () => {
    assert.ok("refused" in pageOf("http://pay.example/x"));
    assert.ok("refused" in pageOf("javascript:alert(1)"));
    assert.ok("refused" in pageOf("https://user:pw@pay.example/"));
    assert.ok("refused" in pageOf(undefined));
    assert.deepEqual(pageOf("https://pay.example/a?b=`c`"), {
      url: "https://pay.example/a?b=%60c%60",
      host: "pay.example",
      warning: undefined,
    });
    const odd = pageOf("https://pаypal.com/");
    assert.ok("warning" in odd && odd.warning);
  });
});
