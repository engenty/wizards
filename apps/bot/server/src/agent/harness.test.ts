import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { testHome } from "../test/fakes.ts";
import { KNOWN_TOOLS, traitOf } from "./harness.ts";

describe("a small model", () => {
  test("an answer without a source says so, one that read something does not", async () => {
    const t = await testHome("Ada", undefined, { level: "basic" });
    try {
      t.model.script.push({ text: "§ 12 says three metres." });
      assert.equal((await t.say("How high may a sauna be?")).unsourced, true);
      t.model.script.push(
        { calls: [{ name: "tool_call", arguments: { name: "task_list", input: {} } }] },
        { text: "You have no tasks." },
      );
      assert.equal((await t.say("Which tasks run?")).unsourced, undefined);
    } finally {
      t.stop();
    }
  });
});

describe("the traits of the tools", () => {
  test("name every tool of a home that changes something or needs more", async () => {
    const t = await testHome("Ada");
    try {
      let names: string[] = [];
      const tools = t.home.tools.bind(t.home);
      t.home.tools = (context) => {
        const made = tools(context);
        names = made.map((tool) => tool.name);
        return made;
      };
      t.model.script.push({ text: "Hello." });
      await t.say("Hi");
      const unnamed = names.filter(
        (name) =>
          !(KNOWN_TOOLS.includes(name) || t.home.skills.owned(name)) && traitOf(name).changes,
      );
      assert.deepEqual(unnamed, []);
    } finally {
      t.stop();
    }
  });
});
