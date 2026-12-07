import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CLIENTS, type Client, forgetEnv } from "@engenty/model-providers/clients";
import { type TestHome, testHome } from "../test/fakes.ts";
import { codexSetting, probeClient } from "./probes.ts";

// The lines below are what the clients and services printed when they failed, in the week the
// setup was built.
const CLAUDE_LIMIT =
  "API Error: 400 You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.";

const bin = mkdtempSync(join(tmpdir(), "wizards-bot-clients-"));
after(() => rmSync(bin, { recursive: true, force: true }));

/** An installed, signed-in client whose turn runs `body` once it has read the message. */
function fakeClient(base: Client, name: string, body: string): Client {
  const file = join(bin, name);
  writeFileSync(
    file,
    `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => {
  const say = (line) => process.stdout.write(JSON.stringify(line) + "\\n");
  ${body}
});
`,
  );
  chmodSync(file, 0o755);
  // The sign-in is decided once per client id; the home's own start decided it for the real client.
  forgetEnv(base.id);
  return {
    ...base,
    bin: file,
    version: async () => "1.0.0",
    auth: async () => "subscription",
  };
}

test("a client runs its test call without the API key the home was started with", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-limited";
  forgetEnv("claude");
  try {
    const keyed = fakeClient(
      CLIENTS.claude,
      "claude-keyed",
      `const text = process.env.ANTHROPIC_API_KEY ? ${JSON.stringify(CLAUDE_LIMIT)} : "ok";
  say({ type: "result", is_error: Boolean(process.env.ANTHROPIC_API_KEY), result: text });`,
    );
    assert.equal((await probeClient(keyed)).state, "ok");
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    forgetEnv("claude");
  }
});

test("the Ollama model Codex is set to, read from its config", () => {
  const home = mkdtempSync(join(tmpdir(), "wizards-bot-codex-"));
  writeFileSync(
    join(home, "config.toml"),
    'model = "glm-5.3:cloud"\nmodel_provider = "ollama"\n\n[profiles.other]\nmodel = "gpt-6"\n',
  );
  assert.deepEqual(codexSetting(home), { model: "glm-5.3:cloud", ollama: true });
  rmSync(home, { recursive: true, force: true });
  assert.deepEqual(codexSetting(join(tmpdir(), "no-codex-here")), { ollama: false });
});

let t: TestHome;
before(async () => {
  t = await testHome("Ada");
});
after(() => t.stop());

test("a home that answers with Ollama alone keeps it; one with another model does not", async () => {
  const kept = (ids: string[]) =>
    JSON.stringify(
      Object.fromEntries(
        ids.map((id) => [id, { state: "ok", said: "", at: "2026-11-20T10:00:00.000Z" }]),
      ),
    );
  for (const [ids, picked] of [
    [["ollama"], true],
    [["ollama", "claude"], false],
  ] as const) {
    const before = await testHome("Ada", undefined, { unpicked: true });
    before.home.db.setMeta("setup.tests", kept([...ids]));
    const { dataDir } = before.home.config;
    before.stop();
    const now = await testHome("Ada", undefined, { unpicked: true, dataDir });
    assert.equal(now.home.models.ollamaPicked(), picked);
    now.stop();
  }
});

test("a pairing code for the setup's own page, not a card in the chat", async () => {
  const before = t.home.store.items().length;
  const pairing = (await (await t.request("/v1/setup/pairing", { body: {} })).json()) as {
    address: string;
    code: string;
    link: string;
  };
  assert.match(pairing.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(pairing.address, t.home.address());
  assert.match(pairing.link, /^wizardsbot:\/\/pair\?home=/);
  assert.equal(t.home.store.items().length, before);
});
