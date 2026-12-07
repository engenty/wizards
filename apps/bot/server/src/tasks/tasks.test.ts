import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AgentDetail } from "@wizards-bot/protocol";
import { z } from "zod";
import { defineTool } from "../agent/tool.ts";
import { WORK_TURNS } from "../agent/turns.ts";
import { type Scripted, type TestHome, testHome } from "../test/fakes.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A home whose events become turns after a moment instead of after seconds. */
async function fastHome(): Promise<TestHome> {
  const t = await testHome("Ada");
  Object.assign(t.home.tasks.timing, { settle: 40, longest: 400, busy: 20 });
  return t;
}

/** Waits until the events that wait were told and every turn they started is done. */
async function settled(t: TestHome, wait = 150): Promise<void> {
  await sleep(wait);
  await t.home.idle();
  await sleep(30);
  await t.home.idle();
}

/** What the model read last: the newest message of its newest request. */
const heard = (t: TestHome): string => t.model.requests.at(-1)?.messages.at(-1)?.content ?? "";

/** Lets the agent set a task with one tool call, as it does when the person asks for it. */
async function setTask(
  t: TestHome,
  name: "when_set" | "schedule_set",
  input: Record<string, unknown>,
): Promise<string> {
  const named = { title: String(input.prompt), ...input };
  t.model.script.push({ calls: [{ name, arguments: named }] }, { text: "Set." });
  await t.say("Set it up");
  const id = t.home.tasks.list(t.home.store.mainAgent().id).at(-1)?.id;
  assert.ok(id, "the task is set");
  return id;
}

describe("a task that waits for an event", () => {
  test("starts at most so many turns in an hour and keeps what happens meanwhile", async () => {
    const t = await fastHome();
    try {
      Object.assign(t.home.tasks.timing, { perHour: 2, hour: 2000 });
      const id = await setTask(t, "when_set", { prompt: "Note it", on: "webhook" });
      const before = t.model.requests.length;
      for (const word of ["one", "two", "three"]) {
        t.model.script.push({ text: `Noted ${word}.` });
        t.home.tasks.happened(id, word);
        await settled(t, 100);
      }
      // The third waits: two turns started in this hour.
      assert.equal(t.model.requests.length, before + 2);
      t.home.tasks.happened(id, "four");
      await settled(t, 2100);
      assert.equal(t.model.requests.length, before + 3);
      assert.match(heard(t), /1\. \d\d:\d\d three\n2\. \d\d:\d\d four/);
    } finally {
      t.stop();
    }
  });
});

describe("longer work", () => {
  const goOn = (done: string, next: string): Scripted => ({
    text: `${done} `,
    calls: [{ name: "go_on", arguments: { done, next } }],
  });

  test("shows what the agent works on while it works", async () => {
    const t = await testHome("Ada");
    try {
      let detail: AgentDetail | undefined;
      t.home.addTools(() => [
        defineTool({
          name: "look",
          description: "Looks.",
          input: z.object({}),
          run: async () => {
            const agent = t.home.store.mainAgent();
            detail = (await (await t.request(`/v1/agents/${agent.id}`)).json()) as AgentDetail;
            return "Seen.";
          },
        }),
      ]);
      t.model.script.push(
        goOn("Sorted the first box.", "Sort the second box"),
        { text: "" },
        { calls: [{ name: "look", arguments: {} }] },
        { text: "Both are sorted." },
      );
      await t.say("Sort the boxes");
      assert.deepEqual(detail?.doing, { what: "Sort the second box", turn: 2, turns: WORK_TURNS });
      assert.equal(detail?.agent.state, "working");
      const agent = t.home.store.mainAgent();
      const after = (await (await t.request(`/v1/agents/${agent.id}`)).json()) as AgentDetail;
      assert.equal(after.doing, undefined);
    } finally {
      t.stop();
    }
  });
});
