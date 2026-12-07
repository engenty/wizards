import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { type WebSocket, WebSocketServer } from "ws";
import type { ChannelContext, Incoming } from "./channels.ts";
import { slackMastraAdapter } from "./slack-mastra.ts";

const SETTINGS = { appToken: "xapp-1-test", botToken: "xoxb-test" };

interface FakeSlack {
  api: string;
  sockets: WebSocket[];
  calls: { method: string; body: Record<string, string> }[];
  refuse: boolean;
  push(envelope: Record<string, unknown>): void;
  close(): Promise<void>;
}

async function read(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

/** A local server that speaks enough of Slack for the Chat SDK's adapter: its Web API and a socket. */
async function fakeSlack(): Promise<FakeSlack> {
  const state: FakeSlack = {
    api: "",
    sockets: [],
    calls: [],
    refuse: false,
    push: (envelope) => state.sockets.at(-1)?.send(JSON.stringify(envelope)),
    async close() {
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  const server = createServer(async (request, response) => {
    const raw = await read(request);
    const method = (request.url ?? "").replace(/^\/api\//, "").replace(/\?.*$/, "");
    let body: Record<string, string>;
    try {
      body = JSON.parse(raw);
    } catch {
      body = Object.fromEntries(new URLSearchParams(raw));
    }
    state.calls.push({ method, body });
    const json = (value: unknown) =>
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (state.refuse) return json({ ok: false, error: "invalid_auth" });
    const port = (server.address() as AddressInfo).port;
    if (method === "auth.test")
      return json({ ok: true, user_id: "UBOT", bot_id: "BBOT", team_id: "T1" });
    if (method === "apps.connections.open")
      return json({ ok: true, url: `ws://127.0.0.1:${port}/link` });
    if (method === "users.info")
      return json({ ok: true, user: { id: "U1", name: "ada", real_name: "Ada" } });
    if (method === "chat.postMessage" || method === "chat.update") {
      return json({ ok: true, ts: `170000000${state.calls.length}.000100`, channel: body.channel });
    }
    return json({ ok: true });
  });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) => {
    state.sockets.push(socket);
    socket.send(
      JSON.stringify({ type: "hello", num_connections: 1, connection_info: { app_id: "A1" } }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  state.api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`;
  return state;
}

async function until<T>(look: () => T | undefined | false | null, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = look();
    if (found) return found;
    if (Date.now() > end) throw new Error("Waited too long.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function listener(): { heard: Incoming[]; context: ChannelContext } {
  const heard: Incoming[] = [];
  return {
    heard,
    context: { receive: (incoming) => heard.push(incoming), publicUrl: undefined, log: () => {} },
  };
}

const message = (event: Record<string, unknown>, id: string) => ({
  envelope_id: id,
  type: "events_api",
  accepts_response_payload: false,
  payload: {
    type: "event_callback",
    team_id: "T1",
    api_app_id: "A1",
    event_id: `Ev${id}`,
    event_time: 1_700_000_001,
    event: { type: "message", event_ts: event.ts, ...event },
  },
});

test("connects in Socket Mode and hears a direct message, not a channel or itself", async () => {
  const fake = await fakeSlack();
  const { heard, context } = listener();
  const stop = await slackMastraAdapter({ api: fake.api }).start(SETTINGS, context);
  try {
    await until(() => fake.sockets.length);
    assert.ok(fake.calls.some((call) => call.method === "auth.test"));
    assert.ok(fake.calls.some((call) => call.method === "apps.connections.open"));
    fake.push(
      message(
        {
          channel_type: "channel",
          channel: "C1",
          user: "U1",
          text: "in a channel",
          ts: "1700000001.000100",
        },
        "1",
      ),
    );
    fake.push(
      message(
        {
          channel_type: "im",
          channel: "D1",
          user: "UBOT",
          bot_id: "BBOT",
          text: "my own",
          ts: "1700000001.000200",
        },
        "2",
      ),
    );
    fake.push(
      message(
        {
          channel_type: "im",
          channel: "D1",
          user: "U1",
          text: "hello <https://x.example|there>",
          ts: "1700000001.000300",
        },
        "3",
      ),
    );
    await until(() => heard.length);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(heard, [{ from: "U1", peer: "slack:D1:", text: "hello there" }]);
  } finally {
    stop();
    await fake.close();
  }
});
