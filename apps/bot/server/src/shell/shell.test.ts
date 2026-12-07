import assert from "node:assert/strict";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import type { AppleContainerCommandRunner } from "@mastra/apple-container";
import type { Folder } from "@wizards-bot/protocol";
import { type TestHome, testHome } from "../test/fakes.ts";
import { networkRules } from "./agentos.ts";
import { AppleContainerEngine, LINUX_IMAGE } from "./apple-container.ts";
import { FolderDrive } from "./drive.ts";
import type { ShellCapabilities, ShellCommand, ShellEngine, ShellResult } from "./engine.ts";

/** An engine that runs nothing and remembers what it was asked. */
class FakeEngine implements ShellEngine {
  readonly name: string;
  readonly preparing = "nothing";
  readonly commands: ShellCommand[] = [];
  available = true;
  answer: Partial<ShellResult> = {};
  constructor(name: string) {
    this.name = name;
  }
  unavailable() {
    return this.available ? null : "not here";
  }
  ready() {
    return true;
  }
  async prepare() {}
  capabilities(): ShellCapabilities {
    return { label: this.name, notes: `${this.name} notes.`, network: "some", folders: "some" };
  }
  async run(command: ShellCommand): Promise<ShellResult> {
    this.commands.push(command);
    return {
      exitCode: 0,
      stdout: "done\n",
      stderr: "",
      timedOut: false,
      changes: [],
      ...this.answer,
    };
  }
  async stop() {}
}

describe("a connected folder in the light shell", () => {
  let root: string;
  let outside: string;
  const folder = (access: Folder["access"]): Folder => ({
    id: "f1",
    name: "data",
    path: root,
    access,
    allow: "ask",
    createdAt: "",
  });
  // The folder tools' rules, as `Folders.locate` applies them.
  const locate = (each: Folder, path: string) => {
    const parts = path.split("/").filter(Boolean);
    if (parts.some((part) => part === ".." || part.startsWith(".")))
      throw new Error(`“${path}” is not a path inside ${each.name}.`);
    return join(each.path, ...parts);
  };

  before(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-drive-")));
    outside = realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-outside-")));
    writeFileSync(join(root, "plan.md"), "# Plan\n");
    writeFileSync(join(root, ".env"), "TOKEN=x");
    writeFileSync(join(outside, "private.txt"), "not yours");
    symlinkSync(join(outside, "private.txt"), join(root, "link.txt"));
    linkSync(join(outside, "private.txt"), join(root, "twin.txt"));
  });

  test("changes nothing without the person's yes to the command", async () => {
    const drive = new FolderDrive(folder("write"), false, locate);
    await assert.rejects(drive.writeFile("/new.md", "x"), /EROFS/);
    const readOnly = new FolderDrive(folder("read"), true, locate);
    assert.equal(readOnly.writable, false, "a folder connected for reading stays read-only");
    assert.ok(!existsSync(join(root, "new.md")));
  });
});

describe("the light shell's limits", () => {
  test("reaches the named sites and the package registries, nothing else", () => {
    const patterns = networkRules(["data.bka.gv.at"]).rules[0]?.patterns ?? [];
    assert.ok(patterns.includes("tcp://data.bka.gv.at:443"));
    assert.ok(patterns.includes("dns://pypi.org"));
    assert.equal(networkRules([]).default, "deny");
  });
});

describe("the full Linux on a Mac", () => {
  test("runs commands with Mastra's Apple container sandbox in /work", async () => {
    const calls: string[][] = [];
    const runner: AppleContainerCommandRunner = {
      async run(args) {
        calls.push(args);
        const ok = { success: true, exitCode: 0, stderr: "", executionTimeMs: 1 };
        if (args[0] === "inspect") {
          // No container before `run`, then one that runs with the labels `run` gave it.
          const created = calls.find((each) => each[0] === "run");
          const labels = Object.fromEntries(
            (created ?? [])
              .flatMap((arg, index) => (created?.[index - 1] === "--label" ? [arg] : []))
              .map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]),
          );
          return {
            ...ok,
            stdout: created
              ? JSON.stringify([
                  { status: "running", configuration: { id: "wizards-shell-c1", labels } },
                ])
              : "[]",
          };
        }
        return { ...ok, stdout: args[0] === "exec" ? "pdftotext version 24\n" : "" };
      },
    };
    const engine = new AppleContainerEngine({ runner, binary: () => "/usr/local/bin/container" });
    assert.equal(engine.unavailable(), null);
    const work = mkdtempSync(join(tmpdir(), "wizards-bot-linux-"));
    const result = await engine
      .run({
        key: "c1",
        command: "pdftotext -v",
        workDir: work,
        hosts: [],
        folders: [],
        locate: () => "",
        timeoutMs: 30_000,
      })
      .catch((error: Error) => error);
    const started = calls.find((each) => each[0] === "run");
    assert.ok(started, "the container was created");
    assert.ok(started.includes(LINUX_IMAGE));
    assert.ok(started.includes(`${work}:/work`));
    assert.ok(!(result instanceof Error), String(result));
    assert.equal(result.stdout, "pdftotext version 24\n");
    await engine.stop();
  });
});

describe("shell_run", () => {
  let t: TestHome;
  let light: FakeEngine;
  let full: FakeEngine;
  let root: string;

  before(async () => {
    t = await testHome("Ada");
    root = realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-shell-")));
    mkdirSync(join(root, "data"));
    mkdirSync(join(root, "notes"));
    t.home.folders.connect({ path: join(root, "data"), access: "write" });
    t.home.folders.connect({ path: join(root, "notes"), access: "read" });
  });
  after(() => t.stop());
  beforeEach(() => {
    light = new FakeEngine("light shell");
    full = new FakeEngine("full Linux");
    t.home.shell.engines.light = light;
    t.home.shell.engines.full = full;
  });

  test("is not there when no engine can run on this computer", async () => {
    light.available = false;
    full.available = false;
    t.model.script.push({ text: "No shell." });
    await t.say("Do you have a shell?");
    const tools = (t.model.requests.at(-1)?.tools ?? []) as {
      name?: string;
      function?: { name: string };
    }[];
    const names = tools.map((tool) => tool.function?.name ?? tool.name);
    assert.ok(names.includes("remember"), "the other tools are there");
    assert.ok(!names.includes("shell_run"));
  });
});
