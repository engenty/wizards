import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Message } from "@wizards-bot/protocol";
import { z } from "zod";
import { type TestHome, testHome } from "../test/fakes.ts";
import { formFields, isDate, numberOf, questionCard, readForm } from "./ask.ts";

const asking = (args: Record<string, unknown>) => ({ calls: [{ name: "ask", arguments: args }] });

describe("a question of an agent", () => {
  let t: TestHome;
  beforeEach(async () => {
    t = await testHome("Ada");
    t.home.db.setMeta("person.lang", "de");
  });
  afterEach(() => t.stop());

  const conversation = () => t.home.store.mainAgent().conversationId;
  const write = async (body: Record<string, unknown>) => {
    const response = await t.request(`/v1/conversations/${conversation()}/messages`, { body });
    await t.home.idle();
    return response;
  };
  const newest = () => t.model.requests.at(-1)?.messages.at(-1);
  const told = () => newest()?.content ?? "";
  const said = () =>
    t.home.store
      .messages(conversation())
      .messages.map((message) => [
        message.role,
        message.parts.map((part) =>
          part.type === "text"
            ? part.text
            : part.type === "card"
              ? part.card.title
              : part.type === "file"
                ? part.file.name
                : part.type,
        ),
      ]);

  describe("with one free answer", () => {
    it("repeats nothing when the thread is read anew", async () => {
      t.model.script.push({ text: "Let me see. ", ...asking({ title: "Wie hoch?" }) });
      await t.say("Darf ich?");
      // biome-ignore lint/suspicious/noExplicitAny: what the home does a minute after the turn
      const turns = t.home.turns as any;
      const entry = await turns.threads.get(conversation());
      clearTimeout(entry.idle);
      entry.subscription.unsubscribe();
      turns.threads.delete(conversation());
      t.model.script.push({ text: "Dann ja." });
      await write({ text: "2,4 m" });
      assert.deepEqual(said().at(-1), ["agent", ["Dann ja."]]);
    });

    it("is answered by a message that names no question, and by no card", async () => {
      t.model.script.push(asking({ title: "Wie hoch?" }));
      await t.say("Darf ich?");
      const card = t.item();
      assert.deepEqual([card.fields, card.actions], [undefined, []]);
      const pressed = await t.request(`/v1/cards/${card.id}/answer`, { body: { action: "reply" } });
      assert.equal(pressed.status, 400);
      t.model.script.push({ text: "Dann ja." });
      await write({ text: "2,4 m" });
      assert.match(told(), /"Wie hoch\?": 2,4 m/);
    });

    it("one of several is answered by name, else the newest", async () => {
      t.model.script.push(asking({ title: "Wie hoch?" }));
      await t.say("Darf ich?");
      const first = t.item();
      t.model.script.push(asking({ title: "Bar oder Karte?" }));
      await write({ text: "Was anderes", answers: null });
      const second = t.item();
      assert.equal(t.home.store.items().length, 2);
      t.model.script.push({ text: "Gut." });
      await write({ text: "2,4 m", answers: first.id });
      assert.match(told(), /"Wie hoch\?": 2,4 m/);
      assert.deepEqual(
        t.home.store.items().map((card) => card.id),
        [second.id],
      );
      t.model.script.push({ text: "Gut." });
      await write({ text: "Karte" });
      assert.match(told(), /"Bar oder Karte\?": Karte/);
    });

    it("is a message like any other when another device was first", async () => {
      t.model.script.push(asking({ title: "Wie hoch?" }));
      await t.say("Darf ich?");
      const card = t.item();
      t.model.script.push({ text: "Dann ja." });
      await write({ text: "2,4 m", answers: card.id });
      t.model.script.push({ text: "Verstanden." });
      await write({ text: "3 m", answers: card.id });
      assert.equal(told(), "3 m");
    });
  });

  describe("with several parts", () => {
    it("of one text is one free answer", async () => {
      t.model.script.push(asking({ title: "Wo?", form: [{ label: "Standort" }] }));
      await t.say("Darf ich?");
      assert.deepEqual(t.item().reply, { placeholder: "Standort" });
      assert.equal(t.item().fields, undefined);
    });
  });

  it("is the message's last word, also of a client that goes on after it", async () => {
    // A client that steps by itself is not suspended: it reads the tool's answer and writes on.
    t.home.addTools((context) => [
      {
        name: "ask_on",
        description: "",
        input: z.object({}),
        silent: true,
        run: async () => {
          const card = t.home.store.createCard(questionCard({ title: "Wie hoch?" }, "de"), {
            agentId: context.agent.id,
            conversationId: context.conversationId,
            messageId: context.draft.id,
          });
          context.draft.add({ type: "card", card });
          return "The question is in the chat.";
        },
      },
    ]);
    t.model.script.push(
      { text: "Moment. ", calls: [{ name: "ask_on", arguments: {} }] },
      { text: "Ich brauche noch die Höhe." },
    );
    await t.say("Darf ich?");
    assert.deepEqual(said().at(-1), ["agent", ["Moment. ", "Wie hoch?"]]);
  });

  it("leaves no line of what the tool does", async () => {
    t.model.script.push(asking({ title: "Wie hoch?" }));
    const reply: Message = await t.say("Darf ich?");
    assert.deepEqual(
      reply.parts.map((part) => part.type),
      ["card"],
    );
  });
});

describe("a form's values", () => {
  it("numbers as people write them", () => {
    assert.equal(numberOf("2,4"), 2.4);
    assert.equal(numberOf("2.4 m", "m"), 2.4);
    assert.equal(numberOf("1.200,50"), 1200.5);
    assert.equal(numberOf("1,200.50"), 1200.5);
    assert.equal(numberOf("-3"), -3);
    assert.equal(numberOf("zwei"), undefined);
    assert.equal(numberOf(""), undefined);
  });
  it("days that exist", () => {
    assert.equal(isDate("2026-12-31"), true);
    assert.equal(isDate("2026-02-31"), false);
    assert.equal(isDate("31.12.2026"), false);
    assert.equal(isDate("morgen"), false);
  });
  it("what the person does not know, where they may say so", () => {
    const part = { label: "Höhe", kind: "number" as const };
    const read = (fields: ReturnType<typeof formFields>) =>
      readForm(fields, { p1: "unsure" }, () => undefined, "de");
    assert.deepEqual(read(formFields([{ ...part, unsure: true }], "de")), {
      values: { p1: "unknown" },
      files: [],
    });
    assert.ok("problem" in read(formFields([part], "de")));
  });
});
