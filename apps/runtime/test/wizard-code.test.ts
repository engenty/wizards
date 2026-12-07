import { pluginToolOf, type WizardDefinition, wizardSchema } from "@engenty/wizards-shared/definition";
import { pluginsOf, requiresOf, withRequires } from "@engenty/wizards-shared/requires";
import { wizardCodeOf, wizardToolOfPath, wizardToolsIn } from "@engenty/wizards-shared/wizard-code";
import { describe, expect, it } from "vitest";
import { declareSandboxTool } from "../src/engine/wizard-code";

const definition = (tools: string[]) =>
  wizardSchema.parse({
    title: "T",
    description: "",
    avatar: "round",
    steps: [
      { id: "work", type: "agent", title: "Work", instructions: "Do it.", tools, output: { format: "text" } },
      { id: "done", type: "result", title: "Done", deliverables: [] },
    ],
  }) as WizardDefinition;

describe("the wizard's own tool ids", () => {
  it("are no plugin's tools", () => {
    expect(wizardCodeOf("wizard.score")).toEqual({ kind: "tool", name: "score" });
    expect(wizardCodeOf("agent.researcher")).toEqual({ kind: "agent", name: "researcher" });
    expect(wizardCodeOf("contacts.list")).toBeNull();
    expect(pluginToolOf("wizard.score")).toBeNull();
    expect(pluginToolOf("contacts.list")).toEqual({ plugin: "contacts", tool: "list" });
    expect(pluginsOf(definition(["wizard.score", "contacts.list"]))).toEqual(["contacts"]);
  });

  it("are in requires, with the code they run and its switch", () => {
    expect(requiresOf(definition(["web_fetch", "wizard.score"]))).toMatchObject({
      tools: ["web_fetch", "wizard.score"],
      run: ["code"],
      features: ["codeSteps"],
    });
    expect(requiresOf(definition(["web_fetch"])).run).toBeUndefined();
  });

  it("are read from tools/ in the workspace, directly and by .ts or .js", () => {
    expect(wizardToolOfPath("tools/score.ts")).toBe("score");
    expect(wizardToolOfPath("tools/rate.js")).toBe("rate");
    expect(wizardToolOfPath("tools/convert/TOOL.md")).toBe("convert");
    expect(wizardToolOfPath("tools/convert/convert.py")).toBeNull();
    expect(wizardToolOfPath("tools/a/b/TOOL.md")).toBeNull();
    expect(wizardToolOfPath("code/score.ts")).toBeNull();
    expect(wizardToolsIn(["tools/a.ts", "tools/a.js", "tools/b.ts"])).toEqual(
      new Map([
        ["a", ["tools/a.ts", "tools/a.js"]],
        ["b", ["tools/b.ts"]],
      ]),
    );
  });
});

const CONVERT = [
  "---",
  "description: Converts a supplier's price list into our item table",
  "input:  { type: object, properties: { file: { type: string } }, required: [file] }",
  "output:",
  "  type: object",
  "  properties:",
  "    items: { type: array }",
  "run: python3 convert.py",
  "hosts: [api.exchangerate.host]",
  "---",
  "Reads the file, maps the supplier's columns.",
].join("\n");

const withHosts = (tools: string[], hosts?: string[]) =>
  wizardSchema.parse({
    title: "T",
    description: "",
    avatar: "round",
    steps: [
      {
        id: "work",
        type: "agent",
        title: "Work",
        instructions: "Do it.",
        tools,
        ...(hosts ? { hosts } : {}),
        output: { format: "text" },
      },
      { id: "done", type: "result", title: "Done", deliverables: [] },
    ],
  }) as WizardDefinition;

describe("a wizard's sandbox tools", () => {
  it("are read from TOOL.md, its schemas in YAML or JSON", () => {
    expect(declareSandboxTool("convert", CONVERT)).toEqual({
      ok: true,
      tool: {
        description: "Converts a supplier's price list into our item table",
        input: { type: "object", properties: { file: { type: "string" } }, required: ["file"] },
        output: { type: "object", properties: { items: { type: "array" } } },
        run: "python3 convert.py",
        hosts: ["api.exchangerate.host"],
        body: "Reads the file, maps the supplier's columns.",
      },
    });
    const json = declareSandboxTool(
      "sum",
      '---\ndescription: Sums\ninput: {"type": "object", "properties": {"n": {"type": "number"}}}\nrun: node sum.js\n---\n',
    );
    expect(json).toMatchObject({ ok: true, tool: { run: "node sum.js", hosts: [] } });
  });

  it("need a sandbox that runs a shell, which requires says where the files are known", () => {
    const def = withHosts(["wizard.convert"], ["api.exchangerate.host"]);
    const paths = ["tools/convert/TOOL.md", "tools/convert/convert.py"];
    expect(requiresOf(def, undefined, paths)).toMatchObject({
      tools: ["wizard.convert"],
      run: ["code"],
      sandbox: "shell",
      features: ["codeSteps"],
    });
    expect(requiresOf(def, undefined, ["tools/convert.ts"]).sandbox).toBeUndefined();
    // A writer that doesn't see the files keeps what the definition says.
    const saved = withRequires(def, undefined, paths);
    expect(withRequires(saved).requires?.sandbox).toBe("shell");
    expect(requiresOf(withHosts(["web_fetch"]), undefined, paths).sandbox).toBeUndefined();
  });
});
