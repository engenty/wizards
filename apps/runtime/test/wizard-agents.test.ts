import { type WizardDefinition, wizardSchema } from "@engenty/wizards-shared/definition";
import { withRequires } from "@engenty/wizards-shared/requires";
import { parseWizardAgent, type WizardAgent } from "@engenty/wizards-shared/wizard-agents";
import { wizardAgentOfPath } from "@engenty/wizards-shared/wizard-code";
import { describe, expect, it } from "vitest";
import { grantOf } from "../src/broker/grant";

const RESEARCHER = `---
description: Finds offers and scores them against the budget
model: high
tools: [web_search, web_fetch, wizard.score]
output: { type: object, properties: { offers: { type: array, items: { type: string } } }, required: [offers] }
---
You research offers and score them against the budget.
`;

const agentOf = (name: string, text: string, paths?: string[]): WizardAgent => {
  const parsed = parseWizardAgent(name, text, paths);
  if (!parsed.ok) {
    throw new Error(parsed.issues.join("\n"));
  }
  return parsed.agent;
};

const definition = (step: Record<string, unknown>) =>
  wizardSchema.parse({
    title: "T",
    description: "",
    avatar: "round",
    steps: [
      { id: "work", type: "agent", title: "Work", instructions: "Do it.", output: { format: "text" }, ...step },
      { id: "done", type: "result", title: "Done", deliverables: [] },
    ],
  }) as WizardDefinition;

describe("an agent's file", () => {
  it("gives the instructions, the model, the tools and the output", () => {
    expect(agentOf("researcher", RESEARCHER, ["tools/score.ts"])).toEqual({
      name: "researcher",
      description: "Finds offers and scores them against the budget",
      model: "high",
      tools: ["web_search", "web_fetch", "wizard.score"],
      output: {
        type: "object",
        properties: { offers: { type: "array", items: { type: "string" } } },
        required: ["offers"],
      },
      instructions: "You research offers and score them against the budget.",
    });
    expect(agentOf("plain", "---\n---\nYou write.")).toMatchObject({
      model: "standard",
      tools: [],
    });
  });

  it("is found in agents/ by its name", () => {
    expect(wizardAgentOfPath("agents/researcher.md")).toBe("researcher");
    expect(wizardAgentOfPath("agents/sub/x.md")).toBeNull();
    expect(wizardAgentOfPath("agents/Bad.md")).toBeNull();
    expect(wizardAgentOfPath("tools/x.md")).toBeNull();
  });
});

describe("a step and the wizard's agents", () => {
  const researcher = agentOf("researcher", RESEARCHER, ["tools/score.ts"]);
  const agents = new Map([["researcher", researcher]]);

  it("are in the run's grant, with the tools their files list", () => {
    const grant = grantOf(withRequires(definition({ agent: "researcher" }), agents));
    expect(grant.tools).toEqual(["agent.researcher", "web_fetch", "web_search", "wizard.score"]);
  });
});
