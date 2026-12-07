import { createCatalogSearch, defineEmbedder } from "@engenty/search-index";
import { describe, expect, it } from "vitest";
import { createToolHarness, type HarnessTool, TOOL_CALL, TOOL_SEARCH } from "./harness.js";

const tool = (name: string, description: string, over: Partial<HarnessTool> = {}): HarnessTool => ({
  name,
  description,
  input: { type: "object", properties: {} },
  ...over,
});

const tools: HarnessTool[] = [
  tool("schedule_set", "Set a task that runs at a time.", {
    input: {
      type: "object",
      properties: { when: { type: "string", description: "The time." }, what: { type: "string" } },
      required: ["when", "what"],
    },
  }),
  tool("remember", "Keep something in mind."),
  tool("browser_open", "Open a web page."),
  tool("agent_create", "Make another agent.", { needs: "standard" }),
  tool("ask", "Ask the person."),
];
const core = ({ name }: HarnessTool) => name === "ask" || name === "remember";

const about = [/time|task|freitag/i, /web|page|öffne/i, /agent|bot/i];
const embedder = defineEmbedder(
  (texts) => Promise.resolve(texts.map((t) => about.map((word) => (word.test(t) ? 1 : 0.1)))),
  { dimensions: 3, modelId: "test" },
);
const harness = (over: Partial<Parameters<typeof createToolHarness>[0]> = {}) =>
  createToolHarness({
    tools,
    core,
    level: "high",
    search: createCatalogSearch({ embedder: () => embedder }),
    foldFrom: 0,
    ...over,
  });

describe("the harness", () => {
  it("keeps the core in the prompt, by name, and the rest behind two tools", () => {
    const { shown, meta } = harness();
    expect(shown.map((t) => t.name)).toEqual(["ask", "remember"]);
    expect(meta.map((t) => t.name)).toEqual([TOOL_SEARCH, TOOL_CALL]);
    expect(meta[0]?.description).toContain("agent_create, browser_open, schedule_set");
  });

  it("keeps a few small tools in the prompt altogether", () => {
    const { shown, meta } = harness({ foldFrom: 6000 });
    expect(shown).toHaveLength(5);
    expect(meta).toEqual([]);
  });

  it("reads out tools it is asked for by name", async () => {
    const found = await harness().find("browser_open, agent_create");
    expect(found).toContain("- browser_open");
    expect(found).toContain("- agent_create");
    expect(found).not.toContain("schedule_set");
  });

  it("gives the tools that may fit with the message, only where the meaning was found", async () => {
    expect(await harness().hint("Erinnere mich am Freitag")).toContain("schedule_set");
    expect(await harness({ search: createCatalogSearch() }).hint("a task at a time")).toBe("");
    const judged = createCatalogSearch({
      embedder: () => embedder,
      judge: async (_query, candidates) => candidates.map(() => 0.1),
    });
    expect(await harness({ search: judged }).hint("Danke")).toBe("");
  });

  it("runs what exists, however the model wrapped the input", () => {
    const { resolve } = harness();
    const input = { when: "fri 9:00", what: "bills" };
    for (const raw of [
      { name: "schedule_set", input },
      { name: "schedule_set", input: JSON.stringify(input) },
      { name: "schedule_set", ...input },
      { name: "schedule_set", arguments: input },
    ]) {
      expect(resolve(raw)).toMatchObject({ ok: true, input, tool: { name: "schedule_set" } });
    }
  });

  it("answers within its room: the last ones by their inputs' names", async () => {
    const large = Array.from({ length: 8 }, (_, n) =>
      tool(`task_${n}`, `A task at a time. ${"x".repeat(1500)}`, {
        input: { type: "object", properties: { when: {}, note: {} }, required: ["when"] },
      }),
    );
    const found = await harness({ tools: large, core: () => false }).find("task");
    expect(found.length).toBeLessThan(7500);
    expect(found).toContain("input: when, note?");
  });
});
