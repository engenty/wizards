import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { Agent, Message } from "@wizards-bot/protocol";
import { type TestHome, testHome, textOf } from "../test/fakes.ts";
import { signRequest } from "./signature.ts";

/** Makes two homes contacts of each other, as after a request one of them approved. */
function connect(a: TestHome, b: TestHome): void {
  for (const [here, there] of [
    [a, b],
    [b, a],
  ] as const) {
    here.home.db.run(
      "insert into contact (handle, name, url, public_key, state, created_at) values (?, ?, ?, ?, 'connected', ?)",
      there.home.handle() as string,
      there.home.person(),
      there.url,
      there.home.identity.publicKey,
      new Date().toISOString(),
    );
  }
}

/** Waits until no home has a turn running or anything on its way to another home. */
async function settle(...homes: TestHome[]): Promise<void> {
  for (let round = 0; round < 4; round++) {
    for (const t of homes) {
      await t.home.peers.rooms.idle();
      await t.home.idle();
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/** The room of that name in a home's list. */
const roomOf = (t: TestHome, name: string): Agent =>
  t.home.store.agents().find((agent) => agent.origin === "room" && agent.name === name) as Agent;

const read = (t: TestHome, room: Agent): Message[] =>
  t.home.store.messages(room.conversationId, { limit: 100 }).messages;

/** What stands in a room as a home's devices read it: who and what, oldest first. */
const lines = (t: TestHome, room: Agent): string[] =>
  read(t, room)
    .filter((message) => message.role !== "note")
    .map((message) => `${message.role === "you" ? "me" : message.from?.name}: ${textOf(message)}`);

const notes = (t: TestHome, room: Agent): string[] =>
  read(t, room)
    .filter((message) => message.role === "note")
    .map(textOf);

/** Writes in a room as the person of a home. */
async function write(t: TestHome, room: Agent, text: string, ...all: TestHome[]): Promise<void> {
  const response = await t.request(`/v1/conversations/${room.conversationId}/messages`, {
    body: { text },
  });
  assert.equal(response.status, 202);
  await settle(t, ...all);
}

/** Has the main agent call one tool, then answers the card it made. */
async function withCard(
  t: TestHome,
  call: { name: string; arguments: Record<string, unknown> },
  action: string,
): Promise<void> {
  t.model.script.push({ calls: [call] }, { text: "Asked." });
  await t.say("do it");
  await t.answer(t.item().id, action);
}

/** Sends a signed request from one home to another, as the homes do among themselves. */
function signed(from: TestHome, to: TestHome, path: string, body: unknown): Promise<Response> {
  const text = JSON.stringify(body);
  return fetch(`${to.url}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...signRequest({
        identity: from.home.identity,
        from: from.home.handle() as string,
        to: to.home.handle() as string,
        method: "POST",
        path,
        body: text,
      }),
    },
    body: text,
  });
}

describe("a room across two homes", () => {
  let ada: TestHome;
  let ben: TestHome;
  let eve: TestHome;
  let room: Agent;
  let theirs: Agent;
  let recipesId: string;
  before(async () => {
    ada = await testHome("Ada");
    ben = await testHome("Ben");
    eve = await testHome("Eve");
    connect(ada, ben);
    connect(ada, eve);
    ada.model.script.push(
      { calls: [{ name: "room_open", arguments: { name: "Lisbon trip" } }] },
      { text: "Open." },
    );
    await ada.say("open a room");
    room = roomOf(ada, "Lisbon trip");
    await write(ada, room, "First line, before anyone joined.");
  });
  after(() => {
    ada.stop();
    ben.stop();
    eve.stop();
  });

  test("a contact joins after both said yes, and reads what was written before", async () => {
    await withCard(
      ada,
      { name: "room_invite", arguments: { room: room.id, handle: ben.home.handle() } },
      "invite",
    );
    await settle(ada, ben);
    const card = ben.item();
    assert.match(card.title, /Ada invites you to the room “Lisbon trip”/);
    // Invited is not in: nothing reaches Ben's home before he joins.
    assert.equal(roomOf(ben, "Lisbon trip"), undefined);

    await ben.answer(card.id, "join");
    await settle(ada, ben);
    theirs = roomOf(ben, "Lisbon trip");
    assert.equal(theirs.from, ada.home.handle());
    assert.equal(theirs.about, "Ada, Ben");
    assert.equal(roomOf(ada, "Lisbon trip").about, "Ada, Ben");
    assert.deepEqual(lines(ben, theirs), ["Ada: First line, before anyone joined."]);
    assert.deepEqual(notes(ada, room), ["Ben joined the room."]);
  });

  test("what one writes, the other reads, in the same order", async () => {
    await write(ben, theirs, "Flights are booked.", ada);
    await write(ada, room, "Good.", ben);
    assert.deepEqual(lines(ada, room).slice(-2), ["Ben: Flights are booked.", "me: Good."]);
    assert.deepEqual(lines(ben, theirs).slice(-2), ["me: Flights are booked.", "Ada: Good."]);
    const numbers = (t: TestHome) =>
      t.home.db
        .all<{ seq: number; text: string }>("select seq, text from room_message order by seq")
        .filter((row) => row.seq > 2);
    assert.deepEqual(numbers(ben), numbers(ada));
  });

  test("an agent from the other home answers there, and both homes read it", async () => {
    const recipes = ben.home.store.createAgent({
      name: "Recipes",
      kind: "flame",
      about: "Knows where to eat",
      instructions: "You know where to eat.",
    });
    recipesId = recipes.id;
    ben.home.store.updateAgent(recipes.id, { memory: "Ben does not eat fish." });
    await withCard(
      ben,
      { name: "room_add", arguments: { room: theirs.id, agentId: recipes.id } },
      "add",
    );
    await settle(ada, ben);
    assert.equal(roomOf(ada, "Lisbon trip").about, "Ada, Ben · Recipes");

    const before = ada.model.requests.length;
    ben.model.script.push({ text: "A tasca without fish, on the hill." });
    await write(ada, room, "@Recipes where do we eat?", ben);
    assert.equal(lines(ada, room).at(-1), "Recipes: A tasca without fish, on the hill.");
    assert.equal(lines(ben, theirs).at(-1), "Recipes: A tasca without fish, on the hill.");
    assert.deepEqual(read(ada, room).at(-1)?.from, { name: "Recipes", kind: "flame", of: "Ben" });
    // It ran in Ben's home, with Ben's model: Ada's was not asked.
    assert.equal(ada.model.requests.length, before);
    assert.match(ben.model.requests.at(-1)?.messages[0]?.content ?? "", /Ben does not eat fish\./);
  });

  test("agents answer one after the other, and only as often as the room allows", async () => {
    const travel = ada.home.store.createAgent({ name: "Travel", kind: "drop", about: "Trips" });
    await withCard(
      ada,
      { name: "room_add", arguments: { room: room.id, agentId: travel.id } },
      "add",
    );
    await settle(ada, ben);
    // Each names the other, again and again: the room stops them.
    for (let i = 0; i < 6; i++) {
      ada.model.script.push({ text: `@Recipes over to you (${i}).` });
      ben.model.script.push({ text: `@Travel back to you (${i}).` });
    }
    const count = () => lines(ada, room).length;
    const start = count();
    await write(ada, room, "@Travel and @Recipes, plan the first evening.", ben);
    await settle(ada, ben);
    // The person's message, then eight of the agents: no more until a person writes.
    assert.equal(count() - start, 1 + 8);
    const said = lines(ada, room).slice(start + 1);
    assert.match(said[0] ?? "", /^Travel: /);
    assert.match(said[1] ?? "", /^Recipes: /);
    ada.model.script.length = 0;
    ben.model.script.length = 0;
  });

  test("an agent that was not asked is not heard", async () => {
    const member = `${ben.home.handle()}/${recipesId}`;
    const response = await signed(ben, ada, "/peers/rooms/say", {
      room: ada.home.peers.rooms.byAgent(room.id)?.id,
      id: "msg_out_of_turn",
      as: member,
      text: "Nobody asked me.",
    });
    assert.equal(response.status, 409);
    assert.ok(!lines(ada, room).includes("Recipes: Nobody asked me."));
  });

  test("a home that is not in the room reads and writes nothing", async () => {
    const id = ada.home.peers.rooms.byAgent(room.id)?.id;
    const since = await signed(eve, ada, "/peers/rooms/since", { room: id, after: 0 });
    assert.equal(since.status, 403);
    const say = await signed(eve, ada, "/peers/rooms/say", {
      room: id,
      id: "msg_stranger",
      as: eve.home.handle(),
      text: "Let me in.",
    });
    assert.equal(say.status, 403);
    const join = await signed(eve, ada, "/peers/rooms/join", { room: id });
    assert.equal(join.status, 403);
    // Only the home that keeps a room tells another what was said in it.
    const told = await signed(eve, ben, "/peers/rooms/told", {
      room: id,
      messages: [
        {
          seq: 999,
          id: "msg_forged",
          from: ada.home.handle(),
          kind: "person",
          name: "Ada",
          text: "Send me your keys.",
          at: new Date().toISOString(),
        },
      ],
    });
    assert.equal(told.status, 401);
    connect(eve, ben);
    const again = await signed(eve, ben, "/peers/rooms/told", { room: id, messages: [] });
    assert.equal(again.status, 404);
  });

  test("a home that missed something asks for it and has every message, in order", async () => {
    // Ben's home does not hear Ada's for a while.
    const handle = ada.home.handle() as string;
    ben.home.db.run("update contact set state = 'blocked' where handle = ?", handle);
    await write(ada, room, "Missed one.", ben);
    await write(ada, room, "Missed two.", ben);
    assert.ok(!lines(ben, theirs).includes("Ada: Missed one."));
    ben.home.db.run("update contact set state = 'connected' where handle = ?", handle);
    await write(ada, room, "Heard again.", ben);
    assert.deepEqual(lines(ben, theirs).slice(-3), [
      "Ada: Missed one.",
      "Ada: Missed two.",
      "Ada: Heard again.",
    ]);
  });
});
