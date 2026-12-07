import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRequestListener } from "@hono/node-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "wizards-sub-"));
// A stand-in for Claude Code: it records its arguments, signs in at the MCP endpoint with the
// config it was handed, and answers in the stream-json shape.
const fake = join(dir, "claude");
writeFileSync(
  fake,
  `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("0.0.0 (fake)"); process.exit(0); }
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" })); process.exit(0); }
fs.writeFileSync(${JSON.stringify(join(dir, "args.json"))}, JSON.stringify(args));
const cfg = JSON.parse(fs.readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8")).mcpServers.wizards;
(async () => {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  fs.writeFileSync(${JSON.stringify(join(dir, "stdin.json"))}, input);
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { ...cfg.headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const text = await res.text();
  const tools = (text.match(/"name":"[a-z_]+"/g) || []).length;
  console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__wizards__edit_wizard" }] } }));
  console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "mcp " + res.status + " tools " + (tools > 5) }] } }));
  console.log(JSON.stringify({ type: "result", is_error: false, session_id: "sess-1", result: "done" }));
})();
`,
);
chmodSync(fake, 0o755);
// A stand-in for Codex that is signed in by its own account but refused by the vendor.
const fakeCodex = join(dir, "codex");
writeFileSync(
  fakeCodex,
  `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("codex-cli 0.0.0"); process.exit(0); }
if (args[0] === "login") { console.log("Logged in using ChatGPT"); process.exit(0); }
fs.writeFileSync(${JSON.stringify(join(dir, "codex-args.json"))}, JSON.stringify({ args, key: Boolean(process.env.WIZARDS_MCP_KEY) }));
console.log(JSON.stringify({ type: "thread.started", thread_id: "t-1" }));
console.log(JSON.stringify({ type: "turn.failed", error: { message: "unexpected status 401 Unauthorized" } }));
`,
);
chmodSync(fakeCodex, 0o755);

process.env.DATA_DIR = dir;
process.env.APP_URL = "http://localhost:5181";
process.env.CLAUDE_BIN = fake;
process.env.CODEX_BIN = fakeCodex;
// Not installed: never offered.
process.env.CURSOR_AGENT_BIN = join(dir, "no-cursor-agent");

let server: ReturnType<typeof createServer>;

beforeAll(async () => {
  const client = await import("../src/db/client");
  await client.migrateControlDb();
  const app = (await import("../src/app")).default;
  server = createServer(getRequestListener(app.fetch));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  // The chat's MCP config points at the port this server listens on.
  const { env } = await import("../src/env");
  (env as { port: number }).port = (server.address() as AddressInfo).port;
}, 30_000);

afterAll(() => server?.close());

describe("studio chat on the Claude subscription", () => {

  it("answers on a chosen client only while it is there", async () => {
    const { chatEngine, setChatEngine } = await import("../src/agents/subscription");
    await setChatEngine("codex");
    expect(await chatEngine()).toBe("codex");
    // A client that is not there, a provider without its key, or credits without an account
    // cannot answer: the first way that can does.
    await setChatEngine("cursor");
    expect(await chatEngine()).toBe("claude");
    await setChatEngine("openai");
    expect(await chatEngine()).toBe("claude");
    await setChatEngine("account");
    expect(await chatEngine()).toBe("claude");
  });

  it("runs the chat on the model of its effort: the catalog's, or the one a person chose", async () => {
    const { chatModel } = await import("../src/models");
    const { setChatModelChoice } = await import("../src/services/chat-models");
    expect((await chatModel("claude", "standard")).ref).toBe("claude/sonnet");
    expect((await chatModel("claude", "high")).ref).toBe("claude/opus");
    await setChatModelChoice("claude", { extra: "haiku" });
    expect((await chatModel("claude", "high")).ref).toBe("claude/haiku");
    expect((await chatModel("claude", "standard")).ref).toBe("claude/sonnet");
    await setChatModelChoice("claude", {});
  });
});
