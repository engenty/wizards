import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { KernelFile } from "@engenty/wizards-shared/definition";
import { describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "wizards-kernel-check-"));
process.env.DATA_DIR = dir;

const example = new URL("../../../packages/kernel/examples/offer/", import.meta.url).pathname;

/** A wizard's code as a map of its files, read as the check reads a workspace. */
const from = (files: Record<string, string>) => ({
  paths: Object.keys(files),
  read: async (path: string) => files[path] ?? null,
});
const file = (edges: Record<string, string[]>, start = Object.keys(edges)[0]) =>
  ({ version: "0.3.0", title: "T", description: "", start, edges }) as KernelFile;
const messages = async (f: KernelFile, files: Record<string, string>) => {
  const { kernelCodeIssues } = await import("../src/kernel/check");
  const { paths, read } = from(files);
  return (await kernelCodeIssues(f, paths, read)).map((issue) => issue.message);
};

describe("the check of a wizard's code", () => {
  it("has nothing to say of the offer example", async () => {
    const files: Record<string, string> = {
      "wizard.ts": readFileSync(`${example}wizard.ts`, "utf8").replace("../../src/types.js", "./kernel-types.js"),
    };
    for (const name of readdirSync(`${example}steps`)) {
      files[`steps/${name}`] = readFileSync(`${example}steps/${name}`, "utf8");
    }
    const offer = JSON.parse(readFileSync(`${example}wizard.json`, "utf8")) as KernelFile;
    expect(await messages(offer, files)).toEqual([]);
  });

  it("names a step file that does not compile, with its line", async () => {
    const said = await messages(file({ ask: ["end"] }), {
      "steps/ask.ts": "export default async (run, ask) => {\n  return { value: await ask({ type: 'form' };\n};\n",
    });
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^steps\/ask\.ts:2: /);
  });

  it("names an eval that does not compile", async () => {
    const said = await messages(file({ ask: ["end"] }), {
      "steps/ask.ts": "export default async () => ({ value: 1 });\n",
      "evals/ask/good.ts": "export default async (run) => ({ score: 1 ;\n",
    });
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^evals\/ask\/good\.ts:1: /);
  });
});
