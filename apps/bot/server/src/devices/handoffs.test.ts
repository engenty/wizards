import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { Device, DeviceResource } from "@wizards-bot/protocol";
import { type TestHome, testHome } from "../test/fakes.ts";

const PHONE: DeviceResource[] = [
  { id: "calendar", kind: "calendar", name: "Calendar", can: ["read", "change"] },
  { id: "reminders", kind: "reminders", name: "Reminders", can: ["read", "change"] },
  { id: "contacts", kind: "contacts", name: "Contacts", can: ["read"] },
  { id: "fld_receipts", kind: "folder", name: "Receipts", can: ["read"] },
];

/** Reads a device's event stream until `until` is in it or the time is up; returns what came. */
async function listen(
  t: TestHome,
  token: string,
  work: () => Promise<void>,
  until: string,
): Promise<string> {
  const stop = new AbortController();
  const response = await fetch(`${t.url}/v1/events`, {
    headers: { authorization: `Bearer ${token}` },
    signal: stop.signal,
  });
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let text = "";
  const reading = (async () => {
    while (!text.includes(until)) {
      const { value, done } = await reader.read();
      if (done) return;
      text += decoder.decode(value);
    }
  })().catch(() => {});
  await work();
  await Promise.race([reading, new Promise((resolve) => setTimeout(resolve, 1500))]);
  stop.abort();
  return text;
}

describe("a question handed to a device", () => {
  let t: TestHome;
  let otherToken: string;

  before(async () => {
    t = await testHome("Ada");
    otherToken = t.home.store.addDevice({ name: "Ada's iPad", kind: "phone" }).token;
  });
  after(() => t.stop());

  const devices = async (): Promise<Device[]> =>
    ((await (await t.request("/v1/devices")).json()) as { devices: Device[] }).devices;

  test("an agent has no way to a device before a device says what it offers", async () => {
    t.model.script.push({ text: "Hello." });
    await t.say("Hi");
    const names = (t.model.requests.at(-1)?.tools ?? []).map(
      (tool) => (tool as { function: { name: string } }).function.name,
    );
    assert.ok(!names.includes("device_ask"));
    const request = t.model.requests.at(-1);
    assert.ok(!`${request?.messages[0]?.content}${request?.context}`.includes("device_ask"));
  });

  test("a device says what it offers; the home keeps the list, never the contents", async () => {
    const put = await t.request("/v1/device/resources", {
      method: "PUT",
      body: { resources: PHONE },
    });
    assert.equal(put.status, 200);
    const phone = (await devices()).find((device) => device.name === "Test phone");
    assert.deepEqual(phone?.resources, PHONE);
    // A device that said nothing offers nothing, and its push token is never shown.
    const pad = (await devices()).find((device) => device.name === "Ada's iPad");
    assert.equal(pad?.resources, undefined);
    assert.ok(!JSON.stringify(await devices()).includes("push"));
    const refused = await t.request("/v1/device/resources", {
      method: "PUT",
      body: { resources: [{ id: "x", kind: "mail", name: "Mail", can: ["read"] }] },
    });
    assert.equal(refused.status, 400);
  });

  test("only the device it is for hears of a hand-off; every device hears what devices offer", async () => {
    const goose = t.home.store.mainAgent();
    const phone = t.home.store.devices().find((device) => device.name === "Test phone");
    assert.ok(phone);
    const make = async () => {
      t.home.handoffs.create(goose, goose.conversationId, phone, "Only for the phone");
      t.home.handoffs.offer(phone.id, PHONE);
    };
    const pad = await listen(t, otherToken, make, "devices.updated");
    assert.match(pad, /devices\.updated/);
    assert.ok(!pad.includes("Only for the phone"));
    const own = await listen(t, t.token, make, "Only for the phone");
    assert.match(own, /handoff\.updated.*Only for the phone/);
  });

  test("an agent of a contact's home or outside never reaches a device", () => {
    const shared = { ...t.home.store.mainAgent(), origin: "shared" as const };
    // biome-ignore lint/complexity/useLiteralKeys: the tools of a turn are private to the hand-offs
    const tools = t.home.handoffs["tools"]({
      agent: shared,
      conversationId: shared.conversationId,
      trigger: { conversationId: shared.conversationId, text: "", channel: "home" },
    } as never);
    assert.deepEqual(tools, []);
    const own = t.home.store.mainAgent();
    // biome-ignore lint/complexity/useLiteralKeys: the tools of a turn are private to the hand-offs
    const guest = t.home.handoffs["tools"]({
      agent: own,
      conversationId: own.conversationId,
      trigger: {
        conversationId: own.conversationId,
        text: "",
        channel: "home",
        guest: { name: "Ben" },
      },
    } as never);
    assert.deepEqual(guest, []);
  });
});
