import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { addWizard } from "../../src/openui/server";

const Text = defineComponent({
  name: "Text",
  description: "A line of text",
  props: z.object({ text: z.string() }),
  component: () => null,
});
const Card = defineComponent({
  name: "Card",
  description: "Holds the answer",
  props: z.object({ children: z.array(z.union([Text.ref])) }),
  component: () => null,
});
const base = createLibrary({ root: "Card", components: [Card, Text] });

describe("the prompt's half of the Wizard component", () => {
  it("puts Wizard among a Card's children, with its token, note and prefill", () => {
    const prompt = addWizard(base).prompt();
    expect(prompt).toMatch(/Card\(children: \(Text \| Wizard\)\[\]\)/);
    expect(prompt).toContain("Wizard(wizard: string, note?: string, prefill?:");
  });
});
