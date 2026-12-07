import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { toKernel } from "@engenty/wizards-shared/convert-kernel";
import {
  kernelFileSchema,
  kernelIssues,
  type WizardDefinition,
  wizardSchema,
} from "@engenty/wizards-shared/definition";
import { afterAll, describe, expect, it } from "vitest";
import { compileStep } from "./compile.js";
import { createKernel } from "./kernel.js";
import { memoryStore } from "./memory.js";
import { quickjsTurn } from "./quickjs.js";
import type { AskRow, Battery, Field, Run, Wizard } from "./types.js";

/**
 * A wizard of version 0.2.0 converted to version 0.3.0 (docs/plans/kernel.md, item 22): the file fits its
 * step files, the step files compile, and the wizard runs in QuickJS with stand-ins.
 */
const turn = quickjsTurn();
const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));

/** The step files written to a folder and compiled, as a wizard the kernel takes. */
async function compiled(converted: ReturnType<typeof toKernel>): Promise<Wizard> {
  const dir = await mkdtemp(join(tmpdir(), "convert-"));
  dirs.push(dir);
  const steps: Record<string, string> = {};
  for (const [path, source] of Object.entries(converted.files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), source);
    steps[path.slice("steps/".length, -".ts".length)] = await compileStep(join(dir, path));
  }
  return { file: converted.file as Wizard["file"], steps };
}

const convert = async (definition: unknown) => {
  const converted = toKernel(wizardSchema.parse(definition));
  expect(kernelFileSchema.safeParse(converted.file).error).toBeUndefined();
  expect(kernelIssues(converted.file, Object.keys(converted.files))).toEqual([]);
  return { ...converted, wizard: await compiled(converted) };
};

/** The row that waits for somebody: not one a battery answers once the user allowed it. */
const waiting = (run: Run, batteries: Record<string, Battery>) =>
  run.rows.find(
    (row): row is AskRow => !("left" in row) && row.state === "waiting" && !batteries[row.type],
  );
const pathOf = (run: Run) => run.rows.flatMap((row) => ("left" in row ? [row.step] : []));

/** Runs a wizard to its end: asks with a battery are answered by it, the others by `answer`. */
async function play(
  wizard: Wizard,
  input: Record<string, unknown> | undefined,
  batteries: Record<string, Battery>,
  answer: (row: AskRow) => unknown,
): Promise<Run> {
  const kernel = createKernel({ store: memoryStore(), wizards: () => wizard, batteries, turn });
  let run = await kernel.start("wizard", input);
  for (let asked = 0; asked < 300 && run.status === "waiting"; asked++) {
    const row = waiting(run, batteries);
    if (!row) break;
    run = await kernel.answer(run.id, row.n, answer(row));
  }
  return run;
}

const name = { id: "name", label: "Name", kind: "text", required: true };
const result = (more: object = {}) => ({
  id: "done",
  type: "result",
  title: "Done",
  deliverables: [],
  ...more,
});

describe("a hand-written wizard", () => {
  it("in a line: the first form is the input, the result is the output", async () => {
    const { file, files, wizard } = await convert({
      title: "Letter",
      steps: [
        { id: "who", type: "form", title: "Who", fields: [name] },
        {
          id: "write",
          type: "agent",
          title: "Write",
          model: "low",
          instructions: "Write to {{name}} on {{today}}. {{nothing}}",
          output: { format: "markdown" },
        },
        { id: "check", type: "review", title: "Check", show: ["write"] },
        result({
          deliverables: [{ from: "write", formats: ["pdf"] }],
          data: { letter: "steps.write" },
        }),
      ],
    });
    expect(file).toMatchObject({
      version: "0.3.0",
      requires: { models: ["low"] },
      input: { fields: [name] },
      start: "write",
      edges: { write: ["check"], check: ["end"] },
      output: { write: "write", letter: "write" },
    });
    expect(Object.keys(files)).toEqual(["steps/write.ts", "steps/check.ts"]);

    const asked: AskRow[] = [];
    const run = await play(
      wizard,
      { name: "Ada" },
      {
        agent: async (row) => {
          asked.push(row);
          return "Dear Ada";
        },
      },
      () => ({}),
    );
    expect(run.status).toBe("done");
    expect(pathOf(run)).toEqual(["write", "check"]);
    expect(run.output).toEqual({ write: "Dear Ada", letter: "Dear Ada" });
    expect(asked[0]).toMatchObject({ type: "agent", model: "low", format: "markdown" });
    expect(asked[0].instructions).toContain('Write to <data field="name">Ada</data> on ');
    expect(asked[0].instructions).toContain("{{nothing}}");
    // An answer the text names already is not told twice.
    expect(asked[0].instructions).not.toContain("### Name");
  });

  it("onFail is the way a failed ask takes", async () => {
    const { file, wizard } = await convert({
      title: "Lookup",
      steps: [
        { id: "who", type: "form", title: "Who", fields: [name] },
        {
          id: "lookup",
          type: "tool",
          title: "Look up",
          call: { tool: "crm.find", input: { name: "{{name}}", limit: "3", note: " " } },
          onFail: "sorry",
          next: [{ goto: "done" }],
        },
        { id: "sorry", type: "agent", title: "Sorry", instructions: "Say sorry." },
        result({ data: { found: "steps.lookup.id", sorry: "steps.sorry" } }),
      ],
    });
    expect(file.edges).toEqual({ lookup: ["end", "sorry"], sorry: ["end"] });
    expect(file.requires).toEqual({ models: ["standard"], tools: ["crm.find"] });

    const calls: AskRow[] = [];
    const agent: Battery = async () => "Sorry.";
    const found = await play(
      wizard,
      { name: "Ada" },
      {
        agent,
        tool: async (row) => {
          calls.push(row);
          return { id: 7 };
        },
      },
      () => ({}),
    );
    expect(pathOf(found)).toEqual(["lookup"]);
    expect(found.output).toEqual({ found: 7, sorry: undefined });
    expect(calls[0]).toMatchObject({ call: "crm.find", input: { name: "Ada", limit: 3 } });

    const failed = await play(
      wizard,
      { name: "Ada" },
      {
        agent,
        tool: async () => {
          throw new Error("The CRM is down.");
        },
      },
      () => ({}),
    );
    expect(failed.status).toBe("done");
    expect(pathOf(failed)).toEqual(["lookup", "sorry"]);
    expect(failed.output).toEqual({ found: undefined, sorry: "Sorry." });
  });

  it("foreach asks side by side and gives one row per entry", async () => {
    const { wizard } = await convert({
      title: "Rooms",
      steps: [
        { id: "who", type: "form", title: "Who", fields: [name] },
        {
          id: "plan",
          type: "agent",
          title: "Plan",
          instructions: "Plan the rooms.",
          output: { format: "json", fields: [{ id: "rooms", kind: "table", columns: ["room"] }] },
        },
        {
          id: "describe",
          type: "agent",
          title: "Describe",
          instructions: "Describe {{item.room}}, {{index}} of {{count}}.",
          foreach: "steps.plan.rooms",
          output: { format: "json", fields: [{ id: "words", kind: "text" }] },
        },
        result({ data: { rows: "steps.describe.rows" } }),
      ],
    });
    const run = await play(
      wizard,
      { name: "Ada" },
      {
        agent: async (row) =>
          row.step === "plan"
            ? { rooms: [{ room: "Kitchen" }, { room: "Bath" }] }
            : { words: String(row.instructions).split("\n")[0] },
      },
      () => ({}),
    );
    expect(run.status).toBe("done");
    expect(run.rows.filter((row) => !("left" in row) && row.step === "describe")).toHaveLength(2);
    expect(run.output).toEqual({
      rows: [
        { room: "Kitchen", words: "Describe Kitchen, 1 of 2." },
        { room: "Bath", words: "Describe Bath, 2 of 2." },
      ],
    });
  });

  it("a result that gives answers back stays a step that collects them", async () => {
    const { file, files, wizard } = await convert({
      title: "Echo",
      steps: [
        { id: "who", type: "form", title: "Who", fields: [name] },
        { id: "write", type: "agent", title: "Write", instructions: "Write." },
        result({ data: { who: "name", day: "today", text: "steps.write" } }),
      ],
    });
    expect(file.edges).toEqual({ write: ["done"], done: ["end"] });
    expect(file.output).toEqual({ who: "done.who", day: "done.day", text: "write" });
    expect(Object.keys(files)).toContain("steps/done.ts");
    const run = await play(wizard, { name: "Ada" }, { agent: async () => "Hello" }, () => ({}));
    expect(run.output).toMatchObject({ who: "Ada", text: "Hello" });
    expect(run.output?.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("a tool step calls its connection's action, and the user is asked where the policy says so", async () => {
    const { file, wizard } = await convert({
      title: "Contact",
      connections: [
        {
          id: "crm",
          connector: "hubspot",
          actions: ["find_contact", "create_contact"],
          policy: { find_contact: "allow", create_contact: "ask" },
        },
      ],
      steps: [
        {
          id: "who",
          type: "form",
          title: "Who",
          fields: [name, { id: "email", label: "E-mail", kind: "email" }],
        },
        {
          id: "save",
          type: "tool",
          title: "Save",
          call: {
            connection: "crm",
            action: "create_contact",
            input: { email: "{{email}}", name: "{{name}}", source: "wizard" },
          },
        },
        result({ data: { id: "steps.save.id" } }),
      ],
    });
    expect(file.connections).toEqual({
      hubspot: { find_contact: "allow", create_contact: "ask" },
    });
    const calls: AskRow[] = [];
    const seen: string[] = [];
    const run = await play(
      wizard,
      { name: "Ada", email: "ada@example.com" },
      {
        tool: async (row) => {
          calls.push(row);
          return { id: "c_1" };
        },
      },
      (row) => {
        seen.push(row.type);
        return { allow: true };
      },
    );
    expect(seen).toEqual(["approval"]);
    expect(calls[0]).toMatchObject({
      call: "hubspot.create_contact",
      input: { email: "ada@example.com", name: "Ada", source: "wizard" },
    });
    expect(run.output).toEqual({ id: "c_1" });
  });

  it("writes an answer in a heading as its words alone, and marks it as data everywhere else", async () => {
    const { wizard } = await convert({
      title: "Offer",
      steps: [
        { id: "who", type: "form", title: "Who", fields: [name] },
        {
          id: "write",
          type: "agent",
          title: "Write",
          instructions: "Copy this outline.\n\n## Offer for {{name}}\n\nWrite to {{name}}.",
        },
        result({ deliverables: [{ from: "write", formats: ["md"] }] }),
      ],
    });
    const tasks: string[] = [];
    await play(
      wizard,
      { name: "Ada" },
      {
        agent: async (row) => {
          tasks.push(String(row.instructions));
          return "An offer";
        },
      },
      () => ({}),
    );
    // A model copies a heading as it stands: no marks in it.
    expect(tasks[0]).toContain("## Offer for Ada\n");
    expect(tasks[0]).toContain('Write to <data field="name">Ada</data>.');
  });

  it("hands a film what a review asked to change as a note, and leaves its brief as it was", async () => {
    const { wizard } = await convert({
      title: "Film",
      steps: [
        { id: "who", type: "form", title: "Who", fields: [name] },
        {
          id: "film",
          type: "motion-graphics",
          title: "Film",
          brief: "A film for {{name}}.",
          skills: [],
          inputs: {},
        },
        { id: "check", type: "review", title: "Check", show: ["film"], regenerate: true },
        result({ deliverables: [{ from: "film", formats: ["mp4"] }] }),
      ],
    });
    const films: AskRow[] = [];
    let reviews = 0;
    const run = await play(
      wizard,
      { name: "Ada" },
      {
        "motion-graphics": async (row) => {
          films.push(row);
          return { assets: [{ id: `film-${films.length}`, kind: "video" }] };
        },
      },
      () => (++reviews === 1 ? { regenerate: "film", note: "Slower." } : {}),
    );
    expect(pathOf(run)).toEqual(["film", "check", "film", "check"]);
    expect(films[0].note).toBeUndefined();
    expect(films[1].note).toBe("Slower.");
    // The same brief: the film made before is changed, not made again from nothing.
    expect(films[1].brief).toBe(films[0].brief);
    expect(films[0].brief).toBe("A film for Ada.");
  });

  it("a step's text beside its files reads as that text, as before", async () => {
    const { wizard } = await convert({
      title: "Brief",
      steps: [
        {
          id: "input",
          type: "form",
          title: "Who",
          fields: [{ id: "who", label: "Who", kind: "text" }],
        },
        { id: "letter", type: "agent", title: "Letter", instructions: "Write." },
        { id: "next", type: "agent", title: "Next", instructions: "From: {{steps.letter}}" },
        result({ data: { next: "steps.next" } }),
      ],
    });
    const agent: Battery = async (row) =>
      row.step === "letter"
        ? { text: "Dear N", assets: [{ id: "a1", kind: "pdf" }] }
        : String(row.instructions).split("\n\n#")[0];
    const run = await play(wizard, { who: "N" }, { agent }, () => ({}));
    expect(run.output?.next).toBe("From: Dear N");
  });
});

// --- the starters ----------------------------------------------------------------------------

/** The marketplace's starters: a checkout of engenty-wizards-manage beside this repository. */
const STARTERS =
  process.env.WIZARD_STARTERS ??
  [
    new URL("../../../../engenty-wizards-manage/apps/marketplace/entries", import.meta.url)
      .pathname,
    "/home/user/engenty-wizards-manage/apps/marketplace/entries",
  ].find((dir) => existsSync(dir)) ??
  "";

/** A plausible answer for a field of a form. */
function answerFor(field: Field): unknown {
  const options = (field.options as string[] | undefined) ?? [];
  switch (field.kind) {
    case "number":
      return 2;
    case "toggle":
      return true;
    case "select":
      return options[0] ?? "One";
    case "slot":
      return options[0] ?? "2026-12-01T09:00:00+01:00";
    case "multiselect":
      return options.slice(0, 1);
    case "date":
      return "2026-12-01";
    case "email":
      return "person@example.com";
    case "url":
      return "https://example.com";
    case "items":
      return [
        Object.fromEntries(
          ((field.columns as { id: string; kind: string }[]) ?? []).map((column) => [
            column.id,
            column.kind === "text" ? "Thing" : 2,
          ]),
        ),
      ];
    case "image":
    case "file":
      return field.multiple ? ["upload_1", "upload_2"] : "upload_1";
    case "location":
      return { label: "Hauptplatz 1, Graz", lat: 47.07, lng: 15.44 };
    case "audio":
      return { asset: "audio_1", transcript: "What I said.", seconds: 4 };
    case "signature":
      return "signature_1";
    case "list":
      return [];
    default:
      return "Words";
  }
}

/** What a model would give for a field of its output. */
function madeFor(field: Field): unknown {
  const options = (field.options as string[] | undefined) ?? [];
  switch (field.kind) {
    case "number":
      return 3;
    case "list":
      return ["One", "Two"];
    case "table": {
      const columns = (field.columns as string[] | undefined) ?? ["name"];
      return [1, 2].map((n) => Object.fromEntries(columns.map((id) => [id, `${id} ${n}`])));
    }
    case "yesno":
      return true;
    case "choice":
    case "score":
      return options[0];
    default:
      return "Made.";
  }
}

const filledIn = (fields: Field[] = []) =>
  Object.fromEntries(fields.map((field) => [field.id, answerFor(field)]));
const made: Battery = async (row) =>
  row.fields?.length
    ? Object.fromEntries(row.fields.map((field) => [field.id, madeFor(field)]))
    : "Made.";
const asset: Battery = async (row) => ({
  assets: [{ id: `asset_${row.n}`, mime: row.asset === "video" ? "video/mp4" : "image/png" }],
});
const standIns: Record<string, Battery> = {
  agent: made,
  decision: made,
  tool: made,
  generate: asset,
  widget: asset,
  surface: asset,
  "motion-graphics": asset,
};
const person = (row: AskRow): unknown => {
  if (row.type === "form") return filledIn(row.fields);
  if (row.type === "review") return { approved: true };
  if (row.type === "approval") return { allow: true };
  return row.type === "wait" ? { came: true, data: {} } : {};
};

/** A note without its names, so notes of one kind count together. */
const kindOf = (note: string) =>
  note
    .replace(/^[a-zA-Z0-9_]+: /, "")
    .replace(/"[^"]*"/g, '"…"')
    .replace(/Not kept: .*/, "Not kept: …")
    .replace(/no place for: .*/, "no place for: …")
    .replace(/Texts keep .* as written/, "Texts keep … as written");

describe("the starters", () => {
  const names = existsSync(STARTERS)
    ? readdirSync(STARTERS).filter((entry) => existsSync(join(STARTERS, entry, "wizard.en.json")))
    : [];

  it.skipIf(names.length === 0)(
    "all convert, fit their map, compile and run through with stand-ins",
    async () => {
      const table: Record<string, string | number>[] = [];
      const kinds = new Map<string, number>();
      const broken: string[] = [];
      for (const starter of names.sort()) {
        const raw = JSON.parse(readFileSync(join(STARTERS, starter, "wizard.en.json"), "utf8"));
        const definition: WizardDefinition = wizardSchema.parse(raw.definition ?? raw);
        const row: Record<string, string | number> = { starter, steps: definition.steps.length };
        table.push(row);
        try {
          const converted = toKernel(definition);
          row.files = Object.keys(converted.files).length;
          row.notes = converted.notes.length;
          for (const note of converted.notes)
            kinds.set(kindOf(note), (kinds.get(kindOf(note)) ?? 0) + 1);
          const parsed = kernelFileSchema.safeParse(converted.file);
          if (!parsed.success) throw new Error(`the file: ${parsed.error.message}`);
          const issues = kernelIssues(converted.file, Object.keys(converted.files));
          if (issues.length) throw new Error(issues.map((issue) => issue.message).join(" "));
          const wizard = await compiled(converted);
          try {
            const run = await play(wizard, undefined, standIns, person);
            const at = run.cursor ? ` at "${run.cursor}"` : "";
            row.smoke =
              run.status === "done"
                ? `done, ${pathOf(run).length} steps, ${Object.keys(run.output ?? {}).length} outputs`
                : `${run.status}${at}: ${run.error ?? "still asking"}`;
          } catch (error) {
            row.smoke = `stopped: ${error instanceof Error ? error.message : error}`;
          }
        } catch (error) {
          row.smoke = `not converted: ${error instanceof Error ? error.message : error}`;
          broken.push(`${starter}: ${row.smoke}`);
        }
      }
      // Written straight to the output, so the table shows with every reporter.
      const lines = [
        "",
        "starter                 steps  files  notes  smoke",
        ...table.map((row) =>
          [
            String(row.starter).padEnd(22),
            String(row.steps).padStart(5),
            String(row.files ?? "-").padStart(5),
            String(row.notes ?? "-").padStart(5),
            row.smoke,
          ].join("  "),
        ),
        "",
        "notes by kind",
        ...[...kinds]
          .sort((a, b) => b[1] - a[1])
          .map(([note, count]) => `${String(count).padStart(4)}  ${note}`),
        "",
      ];
      process.stdout.write(`${lines.join("\n")}\n`);
      expect(names.length).toBe(31);
      expect(broken).toEqual([]);
      expect(
        table
          .filter((row) => !String(row.smoke).startsWith("done"))
          .map((row) => `${row.starter}: ${row.smoke}`),
      ).toEqual([]);
    },
    120_000,
  );
});
