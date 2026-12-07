import type { Part } from "@wizards-bot/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "./i18n";
import { durationOf, rowLine, rowsOf, runsOf, type Step, shownOf, targetOf } from "./steps";

const step = (over: Partial<Step> = {}): Step => ({
  type: "activity",
  label: "Writing a file",
  state: "done",
  ...over,
});
const file = (path: string, over: Partial<Step> = {}) =>
  step({ kind: "file_write", object: { name: path, folderId: "fld_1" }, ...over });
const page = (url?: string, name?: string, over: Partial<Step> = {}) =>
  step({
    kind: "page_read",
    label: "Browser: open",
    object: { ...(url ? { url } : {}), ...(name ? { name } : {}) },
    ...over,
  });
const text = (words: string): Part => ({ type: "text", text: words });

beforeEach(() => {
  vi.stubGlobal("document", { documentElement: {} });
  setLang("de");
});

const shape = (parts: Part[]) =>
  runsOf(parts).map((run) => (run.type === "steps" ? `${run.parts.length} steps` : run.part.type));

describe("runsOf", () => {
  it("makes one run of the steps between two texts, and leaves the texts where they are", () => {
    const parts = [file("a"), file("b"), text("So far."), file("c"), file("d"), text("Done.")];
    expect(shape(parts)).toEqual(["2 steps", "text", "2 steps", "text"]);
  });

  it("never takes a card, a document, an artifact or a file in", () => {
    const parts = [
      file("a"),
      { type: "document", documentId: "doc_1", title: "Plan" },
      file("b"),
      file("c"),
      { type: "artifact", artifactId: "art_1", title: "Chart" },
      { type: "card", card: {} },
    ] as Part[];
    expect(shape(parts)).toEqual(["1 steps", "document", "2 steps", "artifact", "card"]);
  });

  it("looks past empty texts and sources, and takes what was thought between steps", () => {
    const parts: Part[] = [
      { type: "reasoning", text: "First." },
      file("a"),
      text("\n\n"),
      { type: "source", url: "https://example.com" },
      { type: "reasoning", text: "Then." },
      file("b"),
      text("Done."),
    ];
    expect(shape(parts)).toEqual(["4 steps", "source", "text"]);
    // With one step, the thought stays a line of its own.
    expect(shape(parts.slice(0, 2))).toEqual(["reasoning", "1 steps"]);
  });

  it("keeps its place from the first step on, and is the last while nothing follows", () => {
    const [one] = runsOf([file("a")]);
    const [two] = runsOf([file("a"), file("b")]);
    expect(one?.at).toBe(two?.at);
    expect(runsOf([file("a"), text("x")])[0]).toMatchObject({ last: false });
    expect(two).toMatchObject({ last: true });
  });
});

describe("rowsOf", () => {
  it("merges a tool that says nothing more by its label, and one of a newer home", () => {
    const rows = rowsOf([
      step({ label: "Browser: open" }),
      step({ label: "Browser: snapshot" }),
      step({ label: "Browser: open", kind: "teleport" as Step["kind"] }),
    ]);
    expect(rows.map(rowLine)).toEqual([
      { title: "Browser: open", details: ["2×"] },
      { title: "Browser: snapshot", details: [] },
    ]);
  });
});

describe("shownOf", () => {
  const steps = [
    file("a"),
    file("a"),
    file("b", { state: "failed" }),
    file("c", { state: "running" }),
  ];
  const titles = (detail: "none" | "summary" | "all") =>
    shownOf(steps, detail).map((row) => rowLine(row).title);

  it("has what runs now and what failed, each thing once, or every step", () => {
    expect(titles("none")).toEqual(["b", "c"]);
    expect(titles("summary")).toEqual(["a", "b", "c"]);
    expect(titles("all")).toEqual(["a", "a", "b", "c"]);
    const keys = shownOf(steps, "all").map((row) => row.key);
    expect(new Set(keys).size).toBe(4);
  });
});

describe("targetOf", () => {
  const to = (one: Step) => {
    const [row] = rowsOf([one]);
    return row && targetOf(row);
  };

  it("leads to the file, the folder, the document, the agent and the page", () => {
    expect(to(file("law/a.md"))).toEqual({
      to: "file",
      folderId: "fld_1",
      path: "law/a.md",
      folder: false,
    });
    expect(
      to(step({ kind: "folder_look", object: { name: "Docs/2026", folderId: "fld_1" } })),
    ).toEqual({ to: "file", folderId: "fld_1", path: "2026", folder: true });
    expect(to(step({ kind: "agent_ask", object: { agentId: "agt_2", name: "Lex" } }))).toEqual({
      to: "agent",
      id: "agt_2",
    });
    expect(to(page("https://a.at/b"))).toEqual({ to: "page", url: "https://a.at/b" });
  });

  it("leads nowhere from what failed, asked first or is no web address", () => {
    expect(to(file("a", { state: "failed" }))).toBeUndefined();
    expect(to(file("a", { kind: "ask" }))).toBeUndefined();
    expect(to(page("javascript:alert(1)"))).toBeUndefined();
  });
});

describe("durationOf", () => {
  const at = (from: string, to: string) =>
    step({ startedAt: `2026-11-25T10:${from}Z`, endedAt: `2026-11-25T10:${to}Z` });

  it("is the time from the first to the last, short", () => {
    expect(durationOf([at("00:00.000", "00:04.000"), at("00:06.000", "00:12.000")])).toBe("12 s");
    expect(durationOf([at("00:00.000", "00:04.000"), at("01:50.000", "02:05.000")])).toBe("2 min");
    expect(durationOf([step(), step()])).toBeUndefined();
  });
});
