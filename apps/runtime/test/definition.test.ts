import { describe, expect, it } from "vitest";
import {
  branchValues,
  DEFINITION_VERSION,
  type DecisionStep,
  decisionAsAgent,
  itemsTotals,
  nextStepId,
  parseWizard,
  readable,
  waitDurationMs,
} from "@engenty/wizards-shared/definition";
import { EXAMPLE_WIZARD } from "../src/authoring/example";

// The marketplace's entries are checked where they live (the marketplace app); the guide's
// example is this repo's own.
describe("the authoring guide's example", () => {
  it("is a valid wizard", () => {
    const parsed = parseWizard(EXAMPLE_WIZARD);
    expect(parsed.ok).toBe(true);
    expect(parsed.issues).toEqual([]);
  });
});

describe("validator", () => {
  it("rejects a template naming a later field", () => {
    const parsed = parseWizard({
      title: "x",
      steps: [
        { id: "a", type: "agent", title: "A", instructions: "use {{topic}}", tools: [] },
        { id: "p", type: "form", title: "P", fields: [{ id: "topic", label: "T", kind: "text" }] },
        { id: "r", type: "result", title: "R", deliverables: [{ from: "a", formats: ["md"] }] },
      ],
    });
    expect(parsed.ok && parsed.issues.map((i) => i.message).join()).toContain("topic");
  });

  it("follows branches", () => {
    const parsed = parseWizard({
      title: "x",
      steps: [
        { id: "p", type: "form", title: "P", fields: [{ id: "kind", label: "K", kind: "select", options: ["a", "b"] }], next: [{ when: { field: "kind", op: "eq", value: "b" }, goto: "r" }] },
        { id: "q", type: "form", title: "Q", fields: [{ id: "x", label: "X", kind: "text" }] },
        { id: "r", type: "result", title: "R", deliverables: [] },
      ],
    });
    if (!parsed.ok) throw new Error("invalid");
    expect(nextStepId(parsed.wizard, "p", { kind: "b" })).toBe("r");
    expect(nextStepId(parsed.wizard, "p", { kind: "a" })).toBe("q");
  });
});

describe("onFail", () => {
  const wizard = (onFail: string) => ({
    version: 1,
    title: "On fail",
    description: "",
    avatar: "round",
    steps: [
      { id: "work", type: "agent", title: "W", instructions: "x", tools: [], output: { format: "text" }, onFail },
      { id: "done", type: "result", title: "Fertig", deliverables: [] },
    ],
  });

  it("goes to a step of the wizard", () => {
    expect(parseWizard(wizard("done")).issues).toEqual([]);
  });
});

describe("a wait step", () => {
  const wizard = (wait: object, more: object[] = []) => ({
    version: 1,
    title: "Wait",
    description: "",
    avatar: "round",
    steps: [
      { id: "ask", type: "form", title: "Ask", fields: [{ id: "due", kind: "text", label: "D" }] },
      { id: "pause", type: "wait", title: "Pause", ...wait },
      ...more,
      { id: "done", type: "result", title: "Fertig", deliverables: [] },
    ],
  });
  const messages = (raw: unknown) => parseWizard(raw).issues.map((i) => i.message);

  it("takes a time or a date, and the version stays", () => {
    expect(parseWizard(wizard({ for: "2d" })).issues).toEqual([]);
    expect(parseWizard(wizard({ until: "2026-11-10T08:00:00.000Z" })).issues).toEqual([]);
    expect(parseWizard(wizard({ until: "{{due}}" })).issues).toEqual([]);
    expect(DEFINITION_VERSION).toBe("0.2.0");
  });

  it("a duration lasts what it says", () => {
    expect(waitDurationMs("90m")).toBe(90 * 60_000);
    expect(waitDurationMs("6h")).toBe(6 * 3_600_000);
    expect(waitDurationMs("2d")).toBe(2 * 86_400_000);
  });

  it("hands on what branches read, and nothing else", () => {
    const branch = (field: string) => ({
      id: "after",
      type: "agent",
      title: "After",
      instructions: "x",
      tools: [],
      output: { format: "text" },
      next: [{ when: { field, op: "eq", value: true }, goto: "done" }],
    });
    expect(parseWizard(wizard({ for: "1d" }, [branch("steps.pause.waited")])).issues).toEqual([]);
    expect(messages(wizard({ for: "1d" }, [branch("steps.pause.nope")])).length).toBeGreaterThan(0);
    expect(
      branchValues({}, { pause: { json: { waited: true } } })["steps.pause.waited"],
    ).toBe(true);
  });

  describe("for a signal", () => {
    const signal = (more: object = {}) => ({ signal: { name: "paid", key: "{{due}}", ...more } });
    const branch = (field: string) => ({
      id: "after",
      type: "agent",
      title: "After",
      instructions: "x",
      tools: [],
      output: { format: "text" },
      next: [{ when: { field, op: "eq", value: true }, goto: "done" }],
    });

    it("takes a name, a key, a timeout and fields, and the version stays", () => {
      expect(parseWizard(wizard(signal())).issues).toEqual([]);
      expect(parseWizard(wizard(signal({ timeout: "3d", fields: ["amount"] }))).issues).toEqual([]);
      expect(DEFINITION_VERSION).toBe("0.2.0");
    });

    it("hands on came, timedOut and its data, and a list decides which data", () => {
      const reads = (field: string, more: object = {}) =>
        parseWizard(wizard(signal(more), [branch(field)])).issues;
      expect(reads("steps.pause.came")).toEqual([]);
      expect(reads("steps.pause.timedOut")).toEqual([]);
      expect(reads("steps.pause.data.subject")).toEqual([]);
      expect(reads("steps.pause.data.amount", { fields: ["amount"] })).toEqual([]);
      expect(reads("steps.pause.data.subject", { fields: ["amount"] }).length).toBeGreaterThan(0);
      expect(reads("steps.pause.waited").length).toBeGreaterThan(0);
      expect(reads("steps.pause.subject").length).toBeGreaterThan(0);
      expect(reads("steps.pause.data").length).toBeGreaterThan(0);
      expect(reads("steps.pause.came.p").length).toBeGreaterThan(0);
    });

    it("reads a sender's data only below `data`", () => {
      const values = branchValues(
        {},
        {
          pause: {
            json: {
              came: true,
              timedOut: false,
              data: { came: false, timedOut: true, subject: "Ja" },
            },
          },
        },
      );
      expect(values["steps.pause.came"]).toBe(true);
      expect(values["steps.pause.timedOut"]).toBe(false);
      expect(values["steps.pause.data.came"]).toBe(false);
      expect(values["steps.pause.data.subject"]).toBe("Ja");
    });
  });
});

describe("decisions", () => {
  const fields = [
    { id: "refund", kind: "yesno", description: "Does the customer ask for money back?" },
    { id: "topic", kind: "choice", options: ["delivery", "billing"] },
  ];
  /** A wizard whose second step judges a mail; `step` overrides parts of that step. */
  const wizard = (step: Record<string, unknown> = {}) => ({
    title: "x",
    steps: [
      { id: "p", type: "form", title: "P", fields: [{ id: "mail", label: "M", kind: "textarea" }] },
      {
        id: "check",
        type: "decision",
        title: "Check",
        instructions: "Judge {{mail}}",
        output: { fields },
        ...step,
      },
      { id: "thanks", type: "agent", title: "Thanks", instructions: "Write a thank-you note." },
      { id: "refund", type: "agent", title: "Refund", instructions: "Write the refund note." },
      { id: "r", type: "result", title: "R", deliverables: [{ from: "check", formats: ["json"] }] },
    ],
  });
  const checkStep = (step: Record<string, unknown> = {}) => {
    const parsed = parseWizard(wizard(step));
    if (!parsed.ok) {
      throw new Error(parsed.issues.map((i) => i.message).join("; "));
    }
    return parsed.wizard.steps[1] as DecisionStep;
  };

  it("takes yes/no and choice fields; a choice lists its options", () => {
    expect(checkStep().output.fields.map((f) => f.id)).toEqual(["refund", "topic"]);
    const bare = parseWizard(wizard({ output: { fields: [{ id: "topic", kind: "choice" }] } }));
    expect(bare.ok).toBe(false);
  });

  it("takes only yes/no, choice and score questions, and no tools or model", () => {
    const parses = (step: Record<string, unknown>) => parseWizard(wizard(step)).ok;
    expect(parses({ output: { fields: [...fields, { id: "why", kind: "text" }] } })).toBe(false);
    expect(parses({ output: { fields: [] } })).toBe(false);
    // Keys a decision does not have are dropped, and readable() says so.
    expect(readable(wizard({ tools: ["web_search"] }))).toBe(false);
    expect(readable(wizard({ model: "low" }))).toBe(false);
    expect(readable(wizard())).toBe(true);
  });

  it("runs as an agent step on the classifier class with its questions as json fields", () => {
    expect(decisionAsAgent(checkStep())).toMatchObject({
      type: "agent",
      model: "classifier",
      tools: [],
      output: { format: "json", fields },
    });
  });

  it("branches on a yes/no answer", () => {
    const parsed = parseWizard(
      wizard({
        next: [{ when: { field: "steps.check.refund", op: "eq", value: true }, goto: "refund" }],
      }),
    );
    if (!parsed.ok) {
      throw new Error("invalid");
    }
    const after = (refund: boolean) =>
      nextStepId(
        parsed.wizard,
        "check",
        branchValues({ mail: "…" }, { check: { json: { refund, topic: "delivery" } } }),
      );
    expect(after(true)).toBe("refund");
    expect(after(false)).toBe("thanks");
  });
});

describe("concurrency and retries", () => {
  const wizard = (step: Record<string, unknown>) => ({
    title: "x",
    steps: [
      { id: "find", type: "agent", title: "F", instructions: "x", output: { format: "json", fields: [{ id: "offers", kind: "table", columns: ["url"] }] } },
      { id: "check", type: "agent", title: "C", instructions: "{{item.url}}", ...step },
      { id: "r", type: "result", title: "R", deliverables: [] },
    ],
  });
  const messages = (step: Record<string, unknown>) => parseWizard(wizard(step)).issues.map((i) => i.message);

  it("takes retries from 0 to 5 on a step that runs without a person", () => {
    expect(messages({ foreach: "steps.find.offers", retries: 5 })).toEqual([]);
    expect(parseWizard(wizard({ foreach: "steps.find.offers", retries: 6 })).ok).toBe(false);
  });
});

describe("line items", () => {
  it("computes net, VAT and total", () => {
    const field = {
      id: "items",
      label: "Items",
      kind: "items" as const,
      columns: [
        { id: "d", label: "D", kind: "text" as const },
        { id: "q", label: "Q", kind: "number" as const },
        { id: "p", label: "P", kind: "money" as const },
      ],
      vat: { field: "tax" },
    };
    const t = itemsTotals(field, [{ d: "a", q: 2, p: 100 }, { d: "b", q: 1.5, p: 80.5 }], { tax: "20" });
    expect(t.net).toBe(320.75);
    expect(t.vat).toBe(64.15);
    expect(t.gross).toBe(384.9);
  });

  it("totals amounts typed with a decimal comma, as a German number pad gives them", () => {
    const field = {
      id: "items",
      label: "Items",
      kind: "items" as const,
      columns: [
        { id: "q", label: "Q", kind: "number" as const },
        { id: "p", label: "P", kind: "money" as const },
      ],
      vat: { rate: 20 },
    };
    const t = itemsTotals(field, [{ q: "42", p: "1,62" }, { q: "1", p: " 89,90 " }, { q: "x", p: "5" }], {});
    expect(t.net).toBe(157.94);
    expect(t.gross).toBe(189.53);
  });
});

describe("a widget's files", () => {
  const film = {
    title: "x",
    steps: [
      { id: "w", type: "widget", title: "W", entry: "film/ad.html", sample: "film/ad.sample.json" },
      { id: "r", type: "result", title: "R", deliverables: [{ from: "w", formats: ["mp4"] }] },
    ],
  };
  it("are all there", () => {
    expect(parseWizard(film, ["film/ad.html", "film/ad.sample.json"]).issues).toEqual([]);
  });
  it("are named where one is missing", () => {
    const { issues } = parseWizard(film, ["film/ad.html"]);
    expect(issues.map((i) => i.stepId)).toEqual(["w"]);
  });
});

describe("one result per entry, prefilled fields, lists gone through row by row", () => {
  const wizard = (steps: unknown[], lists?: unknown[]) =>
    parseWizard({ title: "x", lists, steps: [...steps, { id: "r", type: "result", title: "R", deliverables: [] }] });
  const shots = {
    id: "script",
    type: "agent",
    title: "S",
    instructions: "write",
    tools: [],
    output: { format: "json", fields: [{ id: "shots", kind: "table", columns: ["still"] }] },
  };

  it("takes a table of an earlier step as the entries of an image step", () => {
    const parsed = wizard([
      shots,
      { id: "stills", type: "generate", title: "I", asset: "image", foreach: "steps.script.shots", prompt: "{{item.still}} {{index}}/{{count}}" },
      { id: "clips", type: "generate", title: "V", asset: "video", foreach: "steps.script.shots", referenceImage: "stills", prompt: "move" },
    ]);
    expect(parsed.issues).toEqual([]);
  });

  it("refuses {{item}} without foreach, and foreach on a document", () => {
    const parsed = wizard([
      shots,
      { id: "a", type: "generate", title: "I", asset: "image", prompt: "{{item.still}}" },
      { id: "b", type: "generate", title: "D", asset: "document", foreach: "steps.script.shots", prompt: "x" },
    ]);
    expect(parsed.issues.map((i) => i.stepId)).toEqual(["a", "b"]);
  });

  it("refuses a prefill that names no earlier step", () => {
    const parsed = wizard([
      { id: "p", type: "form", title: "P", fields: [{ id: "items", label: "I", kind: "items", columns: [{ id: "d", label: "D", kind: "text" }], prefill: "steps.later.rows" }] },
    ]);
    expect(parsed.issues).toHaveLength(1);
  });
});

describe("how many files a field takes", () => {
  const photos = (extra: Record<string, unknown>) =>
    parseWizard({
      title: "x",
      steps: [
        {
          id: "p",
          type: "form",
          title: "P",
          fields: [{ id: "photos", label: "Photos", kind: "image", ...extra }],
        },
        { id: "r", type: "result", title: "R", deliverables: [] },
      ],
    });

  it("takes min and max on a field with several files", () => {
    expect(photos({ multiple: true, min: 2, max: 6 }).issues).toEqual([]);
  });

  it("refuses them on a single file, and a min above the max", () => {
    expect(photos({ max: 3 }).issues).toHaveLength(1);
    expect(photos({ multiple: true, min: 5, max: 2 }).issues).toHaveLength(1);
  });
});

describe("a wizard's themes", () => {
  const steps = [
    { id: "p", type: "form", title: "P", fields: [{ id: "topic", label: "T", kind: "text" }] },
    { id: "r", type: "result", title: "R", deliverables: [] },
  ];

  it("names themes of the space and the built-in ones", () => {
    const parsed = parseWizard({ title: "x", themes: ["halloween", "@wizards/winter", "brand"], steps });
    expect(parsed.ok).toBe(true);
    expect(parsed.issues).toEqual([]);
  });

  it("has no style any more", () => {
    expect(parseWizard({ title: "x", style: { accent: "#ff7a1a" }, steps } as never).issues).toEqual([]);
  });
});

describe("a person's step: timeout, remind, approve", () => {
  const page = (more: object) => ({
    id: "ask",
    type: "form",
    title: "A",
    fields: [{ id: "x", kind: "text", label: "X" }],
    ...more,
  });
  const made = { id: "made", type: "agent", title: "M", instructions: "x", tools: [], output: { format: "text" } };
  const end = { id: "done", type: "result", title: "E", deliverables: [] };
  const issues = (...steps: object[]) =>
    parseWizard({ version: 1, title: "T", description: "", avatar: "round", steps }).issues.map(
      (i) => i.message,
    );

  it("a branch reads timedOut only of a step with a timeout", () => {
    const next = [{ when: { field: "steps.ask.timedOut", op: "eq", value: true }, goto: "done" }];
    expect(issues(page({ timeout: "1d", next }), end)).toEqual([]);
    expect(issues(page({ next }), end).length).toBeGreaterThan(0);
  });
});
