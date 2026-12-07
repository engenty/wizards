import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convertArrayToReadableStream, MockLanguageModelV3 } from "ai/test";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Goose takes what the person writes while it works: before its next step, or after its answer.
// In developer mode a turn also sends its prompt and each step.

const dir = mkdtempSync(join(tmpdir(), "wizards-assistant-signals-"));
process.env.DATA_DIR = join(dir, "data");
process.env.APP_URL = "http://localhost:5181";
process.env.LOCAL_ACCESS_KEY = "test-key";
process.env.PLUGINS_DIR = join(dir, "plugins");
process.env.PLUGINS_WATCH = "0";
process.env.PLUGIN_JOBS = "0";
process.env.AI_GATEWAY_API_KEY = "";
process.env.OPENAI_API_KEY = "";
process.env.ANTHROPIC_API_KEY = "";
process.env.ASSISTANT_DEV = "1";

/** What the scripted model answers, one entry per model call; each may wait for the test first. */
const script: { wait?: Promise<void>; chunks: unknown[] }[] = [];
const prompts: string[] = [];
const usage = { inputTokens: { total: 120, noCache: 120 }, outputTokens: { total: 8, text: 8 } };
const say = (text: string) => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
];
const model = new MockLanguageModelV3({
  doStream: async (options: any) => {
    prompts.push(JSON.stringify(options.prompt));
    const next = script.shift();
    if (!next) {
      throw new Error("The script has no more answers.");
    }
    await next.wait;
    return { stream: convertArrayToReadableStream(next.chunks as never[]) };
  },
});
const scripted = async () => ({
  model,
  ref: "test/scripted",
  vendor: "test",
  gateway: false,
  metered: true,
});
vi.mock("../src/models.js", async (original) => ({
  ...(await original<typeof import("../src/models.js")>()),
  textModel: scripted,
  chatModel: scripted,
  // The chat answers on an OpenAI key, whose model is the script.
  chatWayReady: async (way: string) => way === "openai",
}));

type App = { fetch: (req: Request) => Response | Promise<Response> };
let app: App;
let cookie = "";

const url = (path: string) => `http://localhost:5181${path}`;
const send = (method: string, path: string, body?: unknown) =>
  app.fetch(
    new Request(url(path), {
      method,
      headers: { cookie, "content-type": "application/json", origin: "http://localhost:5181" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

/** Reads an SSE answer event by event; `until` stops once an event of that name came. */
function reader(res: Response) {
  const stream = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const seen: { event: string; data: any }[] = [];
  return {
    seen,
    async until(name: string) {
      for (;;) {
        const found = seen.find((e) => e.event === name);
        if (found) {
          return found.data;
        }
        const { done, value } = await stream.read();
        if (done) {
          throw new Error(`The stream ended before "${name}".`);
        }
        buffer += decoder.decode(value, { stream: true });
        let at = buffer.indexOf("\n\n");
        while (at !== -1) {
          const chunk = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          const event = chunk.match(/^event: (.*)$/m)?.[1] ?? "message";
          const data = chunk
            .split("\n")
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim())
            .join("\n");
          seen.push({ event, data: JSON.parse(data) });
          at = buffer.indexOf("\n\n");
        }
      }
    },
  };
}

/** A promise the test resolves when it has done its part. */
function gate() {
  let open = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

beforeAll(async () => {
  const client = await import("../src/db/client");
  await client.migrateControlDb();
  await client.openTenantDb("local");
  app = (await import("../src/app")).default;
  const entered = await app.fetch(new Request(url("/api/local/enter?k=test-key")));
  cookie = (entered.headers.get("set-cookie") ?? "").split(";")[0];
}, 60_000);

describe("messages written while Goose works", () => {
  it("start the turn again when they came after its last step", async () => {
    await send("POST", "/api/studio/assistant/chat/new");
    const asked = gate();
    const signalled = gate();
    script.push(
      {
        wait: (async () => {
          asked.open();
          await signalled.wait;
        })(),
        chunks: say("Hallo!"),
      },
      { chunks: say("Blau ist notiert.") },
    );
    const res = await send("POST", "/api/studio/assistant/turn", { message: "Hallo" });
    const events = reader(res);
    const { runId } = await events.until("run_started");
    await asked.wait;
    await send("POST", `/api/studio/assistant/run/${runId}/signal`, {
      ref: "p-2",
      message: "Merk dir Blau.",
    });
    signalled.open();
    const taken = await events.until("signal");
    expect(taken.answerId).toEqual(expect.any(String));
    const done = await events.until("done");
    expect(done.reply).toBe("Blau ist notiert.");
    // Without developer mode asked for, no steps.
    expect(events.seen.some((e) => e.event === "step")).toBe(false);
    const chat = await (await send("GET", "/api/studio/assistant/chat")).json();
    expect(chat.messages.map((m: { content: string }) => m.content)).toEqual([
      "Hallo",
      "Hallo!",
      "Merk dir Blau.",
      "Blau ist notiert.",
    ]);
    // The turn is over: nothing more goes in.
    expect(
      (
        await send("POST", `/api/studio/assistant/run/${runId}/signal`, {
          ref: "p-3",
          message: "Noch was",
        })
      ).status,
    ).toBe(404);
  });
});

