import { describe, expect, it } from "vitest";
import { parseWizard } from "@engenty/wizards-shared/definition";
import { firstRowAt, type ListDef, listAsMarkdown, patchCells, rowKey } from "@engenty/wizards-shared/store";

const providers: ListDef = {
  id: "providers",
  title: "Anbieter",
  key: "provider",
  columns: [
    { id: "provider", name: "Anbieter", type: "text", required: true },
    { id: "amount", name: "Betrag", type: "number", format: { style: "currency", currency: "EUR" } },
    { id: "last", name: "Zuletzt", type: "date", format: { kind: "date" } },
    { id: "path", name: "Weg", type: "text", format: { style: "multiline" } },
  ],
};

describe("when a row is saved", () => {
  it("stands after every row the list holds, even within one millisecond", () => {
    const now = Date.now();
    expect(firstRowAt([])).toBeGreaterThanOrEqual(now);
    // A row saved this very millisecond (or stamped ahead): the next one comes after it.
    expect(firstRowAt([{ createdAt: new Date(now + 5) }, { createdAt: new Date(now - 9) }])).toBe(now + 6);
  });
});

describe("list rows", () => {

  it("matches rows on the key column whatever the spelling", () => {
    expect(rowKey(providers, { provider: " Notion " })).toBe("notion");
    expect(rowKey(providers, { provider: "" })).toBeNull();
    expect(rowKey({ ...providers, key: undefined }, { provider: "Notion" })).toBeNull();
  });

  it("changes only the cells a patch names and drops cells of removed columns", () => {
    const current = { provider: "Notion", amount: 96, last: "2026-08-03", path: "Mail", old: "x" };
    expect(patchCells(providers, current, { last: "2026-09-03" })).toEqual({
      provider: "Notion",
      amount: 96,
      last: "2026-09-03",
      path: "Mail",
    });
  });

  it("reads as a Markdown table of raw values", () => {
    const text = listAsMarkdown(providers, [
      { id: "1", cells: { provider: "Notion", amount: 96, last: "2026-09-03" }, updatedAt: "" },
    ]);
    expect(text).toContain("| provider | amount | last | path |");
    expect(text).toContain("| Notion | 96 | 2026-09-03 |  |");
    expect(listAsMarkdown(providers, [])).toBe("(empty)");
  });
});

const wizard = {
  title: "Rechnungen",
  lists: [providers],
  connections: [{ id: "mailbox", kind: "mail" }],
  steps: [
    {
      id: "start",
      type: "form",
      title: "Start",
      fields: [
        { id: "mail", label: "Postfach", kind: "connection", connection: "mailbox", required: true },
        { id: "known", label: "Anbieter", kind: "list", list: "providers" },
        { id: "docs", label: "Auszüge", kind: "file", multiple: true, camera: true },
      ],
    },
    {
      id: "collect",
      type: "agent",
      title: "Sammeln",
      instructions: "Bekannt: {{lists.providers}}. Dateien: {{docs}}",
      connections: ["mailbox"],
      tools: ["browser"],
      output: { format: "json" },
    },
    { id: "check", type: "review", title: "Prüfen", show: ["collect", "lists.providers"] },
    {
      id: "done",
      type: "result",
      title: "Fertig",
      deliverables: [
        { from: "collect", formats: ["zip", "xlsx"] },
        { from: "lists.providers", formats: ["xlsx"] },
      ],
    },
  ],
};

describe("lists and connections in a wizard", () => {
  it("accepts a wizard that keeps a list and reads a mailbox", () => {
    const parsed = parseWizard(wizard);
    expect(parsed.ok && parsed.issues).toEqual([]);
  });

  it("refuses a list column the data-table schema does not know", () => {
    const broken = structuredClone(wizard) as any;
    broken.lists[0].columns[1] = { id: "amount", name: "Betrag", type: "number" };
    expect(parseWizard(broken).ok).toBe(false);
  });
});
