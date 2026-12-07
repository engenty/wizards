import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Card } from "@wizards-bot/protocol";
import { type TestHome, testHome, textOf } from "../test/fakes.ts";

const TABLE = [
  "root = Column([title, tasks])",
  'title = Text("Open tasks", "h3")',
  'tasks = Table([{"task": "Offer", "due": "Friday"}, {"task": "Invoice", "due": "Monday"}])',
].join("\n");

const FORM = [
  "root = Column([form])",
  'form = Form([people, day], "Send", "Table for Friday")',
  'people = Field("people", "number", "How many people", true)',
  'day = Field("day", "select", "Which day", true, ["Friday", "Saturday"], "Friday")',
].join("\n");

const cards = (t: TestHome): Card[] =>
  t.home.store
    .messages(t.home.store.mainAgent().conversationId, { limit: 20 })
    .messages.flatMap((message) => message.parts)
    .flatMap((part) => (part.type === "card" ? [part.card] : []));

const show = (view: string, title = "Open tasks") => ({
  calls: [{ name: "show_view", arguments: { title, text: "Offer on Friday.", view } }],
});

describe("show_view", () => {
  test("a valid view is stored as a card with the view", async () => {
    const t = await testHome("Ada");
    try {
      t.model.script.push(show(TABLE), { text: "Your open tasks." });
      const answer = await t.say("Show my open tasks as a table");
      const [card] = cards(t);
      assert.deepEqual(card?.view, { program: TABLE, library: "engenty:core/1" });
      assert.equal(card?.kind, "info");
      assert.equal(card?.level, "update");
      assert.equal(card?.title, "Open tasks");
      // A device that cannot draw the view shows the card's text.
      assert.equal(card?.body, "Offer on Friday.");
      assert.equal(textOf(answer), "Your open tasks.");
      // The card reaches a device as it was stored.
      const read = (await (
        await t.request(`/v1/conversations/${card?.conversationId}/messages`)
      ).json()) as { messages: { parts: { type: string; card?: Card }[] }[] };
      const sent = read.messages.flatMap((message) => message.parts).find((part) => part.card);
      assert.equal(sent?.card?.view?.program, TABLE);
    } finally {
      t.stop();
    }
  });

  test("a view with a form waits for the person", async () => {
    const t = await testHome("Ada");
    try {
      t.model.script.push(show(FORM, "Table for Friday"), { text: "Fill it in." });
      await t.say("Book a table");
      const card = t.item();
      assert.equal(card.kind, "question");
      assert.equal(card.level, "needs_you");
      assert.equal(card.view?.program, FORM);
      assert.deepEqual(card.actions, []);
    } finally {
      t.stop();
    }
  });
});
