import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { AgentRecord } from "../store/store.ts";
import { type TestHome, testHome } from "../test/fakes.ts";

describe("a task one agent handed to another", () => {
  let dataDir: string;
  let t: TestHome;
  let law: AgentRecord;

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "wizards-bot-handed-"));
    t = await testHome("Ada", undefined, { dataDir });
    law = t.home.store.createAgent({ name: "Building law", kind: "drop", about: "Knows the law." });
  });
  afterEach(() => t.stop());

  const goose = () => t.home.store.mainAgent();
  const waitsFor = async () => {
    const response = await t.request("/v1/agents");
    const { agents } = (await response.json()) as {
      agents: { main: boolean; waitsFor?: unknown }[];
    };
    return agents.find((agent) => agent.main)?.waitsFor;
  };
  const until = async (ready: () => unknown) => {
    for (let tries = 0; tries < 200 && !ready(); tries++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(ready());
  };
  const handOver = () =>
    t.model.script.push(
      { calls: [{ name: "agent_message", arguments: { id: law.id, text: "May I build?" } }] },
      { text: "I handed it over." },
    );
  const ask = { calls: [{ name: "ask", arguments: { title: "Which zone?", hint: "Zone" } }] };

  /** Goose handed the task over and is done; the other agent asks the person. */
  const handOverAndAsk = async () => {
    let go: () => void = () => {};
    const hold = new Promise<void>((resolve) => {
      go = resolve;
    });
    handOver();
    t.model.script.push({ ...ask, text: "I need one thing. ", hold });
    await t.request(`/v1/conversations/${goose().conversationId}/messages`, {
      body: { text: "Ask the law" },
    });
    await until(() => t.model.requests.length === 3 && goose().state === "idle");
    assert.deepEqual(await waitsFor(), [{ agentId: law.id }]);
    go();
    await t.home.idle();
  };

  it("ends when the agent is removed", async () => {
    await handOverAndAsk();
    t.home.removeAgent(law.id);
    assert.equal(await waitsFor(), undefined);
  });
});
