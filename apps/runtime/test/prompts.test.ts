import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { authoringGuide } from "../src/authoring/guide.js";
import { type PromptFile, promptSections } from "../src/prompts.js";

const SRC = join(import.meta.dirname, "../src");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name))
      : e.name.endsWith(".ts")
        ? [join(dir, e.name)]
        : [],
  );
}

/**
 * Every `prompt("file", "section"` in the code. A section given as a template literal
 * (`document.${kind}`) counts as the prefix before its first `${`.
 */
function calls(): { file: string; section: string; prefix: boolean }[] {
  const found: { file: string; section: string; prefix: boolean }[] = [];
  const CALL = /\bprompt\(\s*"(\w+)",\s*(?:"([\w.-]+)"|`([\w.-]*)\$\{)/g;
  for (const path of sources(SRC)) {
    for (const m of readFileSync(path, "utf8").matchAll(CALL)) {
      found.push(
        m[2] !== undefined
          ? { file: m[1], section: m[2], prefix: false }
          : { file: m[1], section: m[3], prefix: true },
      );
    }
  }
  return found;
}

describe("prompts", () => {
  it("every section the code asks for exists", () => {
    for (const c of calls()) {
      const names = [...promptSections(c.file as PromptFile).keys()];
      const ok = c.prefix ? names.some((n) => n.startsWith(c.section)) : names.includes(c.section);
      expect(ok, `prompts/${c.file}.md#${c.section}`).toBe(true);
    }
  });

  it("the guide tells of waits only while a run can do them", () => {
    expect(authoringGuide()).not.toContain("type WaitStep");
    expect(authoringGuide([], [], [], [], { durableRuns: true })).toContain("type WaitStep");
  });

  it("the guide tells of code steps only while a run can do them", () => {
    expect(authoringGuide()).not.toContain("Code steps.");
    expect(authoringGuide([], [], [], [], { codeSteps: true })).toContain("Code steps.");
  });
});
