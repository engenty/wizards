import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Dateien's mounts of a plugin's kind (`registerMountKind`): mounted through the kind's
// `prepare`, listed and indexed through its reader, a file moved at the source keeps its row by
// the source's id, a file gone by its id goes, and where the changes go on from is kept.

const dir = mkdtempSync(join(tmpdir(), "wizards-dateien-kinds-"));
const pluginsDir = join(dir, "plugins");
process.env.DATA_DIR = join(dir, "data");
process.env.APP_URL = "http://localhost:5181";
process.env.LOCAL_ACCESS_KEY = "test-key";
process.env.PLUGINS_DIR = pluginsDir;
process.env.PLUGINS_WATCH = "0";
process.env.PLUGIN_JOBS = "0";
process.env.AI_GATEWAY_API_KEY = "";
process.env.OPENAI_API_KEY = "";
process.env.ANTHROPIC_API_KEY = "";
process.env.FEATURES = "dateien=on";

function put(path: string, content: string) {
  const file = join(pluginsDir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

// A drive in memory: files by id, and the changes it tells next.
put("drive/engenty.plugin.json", JSON.stringify({ id: "drive", name: "Drive", version: "0.1.0" }));
put(
  "drive/src/plugin.ts",
  `import { definePlugin } from "@engenty/wizards/plugin";

const memo = ((globalThis as any).__memo ??= { files: new Map(), next: null });
const entry = (id: string, f: { path: string; text: string; modified: number }) => ({
  id, path: f.path, size: f.text.length, modified: f.modified, version: String(f.modified),
});

export default definePlugin(({ server }) => {
  memo.server = server;
  server.registerMountKind({
    kind: "memo",
    async prepare({ source }) {
      if (source.tree !== "kunden") {
        throw new Error("There is no tree " + source.tree + ".");
      }
      return { source: { tree: "kunden" }, name: "Kunden", where: "memo://kunden" };
    },
    open() {
      return {
        async *list() {
          for (const [id, f] of memo.files) yield entry(id, f);
        },
        async changes(cursor) {
          if (cursor === null || !memo.next) return { changed: [], gone: [], cursor: cursor ?? "1" };
          const next = memo.next;
          memo.next = null;
          return next;
        },
        async read(path, opts) {
          const f = opts?.id ? memo.files.get(opts.id) : [...memo.files.values()].find((x) => x.path === path);
          if (!f) throw new Error("gone");
          return new TextEncoder().encode(f.text);
        },
        async stat(path, opts) {
          const f = opts?.id ? memo.files.get(opts.id) : null;
          return f ? entry(opts.id, f) : null;
        },
        async write() {
          throw new Error("read only");
        },
      };
    },
    canWrite: async () => memo.mayWrite === true,
  });
});
`,
);

const memo = ((globalThis as any).__memo ??= { files: new Map(), next: null });

type App = { fetch: (req: Request) => Response | Promise<Response> };
let app: App;
let cookie = "";
let spaceId = "";
let client: typeof import("../src/db/client");

const url = (path: string) => `http://localhost:5181${path}`;
const send = (method: string, path: string, body?: unknown) =>
  app.fetch(
    new Request(url(path), {
      method,
      headers: { cookie, "content-type": "application/json", origin: "http://localhost:5181" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
const json = async (res: Response | Promise<Response>) => (await res).json() as Promise<any>;
const local = <T>(fn: () => T | Promise<T>) => client.withTenant("local", fn);

beforeAll(async () => {
  memo.files.set("a", { path: "A1/angebot.md", text: "# Angebot\n\nGlasfaser für Linz.", modified: 1 });
  memo.files.set("b", { path: "A1/notiz.txt", text: "Rahmenvertrag WIN-6.", modified: 1 });
  client = await import("../src/db/client");
  await client.migrateControlDb();
  await client.openTenantDb("local");
  const { loadPlugins } = await import("../src/plugins/loader");
  await loadPlugins();
  app = (await import("../src/app")).default;
  const entered = await app.fetch(new Request(url("/api/local/enter?k=test-key")));
  cookie = (entered.headers.get("set-cookie") ?? "").split(";")[0];
  const spaces = await import("../src/services/spaces");
  spaceId = (await local(() => spaces.defaultSpace("local"))).id;
}, 60_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("Dateien, a plugin's mount kinds", () => {
  it("refuses a kind no plugin brings, and a source the kind can't reach", async () => {
    const none = await send("POST", `/api/studio/spaces/${spaceId}/mounts`, {
      kind: "nope",
      source: {},
      see: ["team"],
      wizards: "all",
    });
    expect(none.status).toBe(400);
    const wrong = await send("POST", `/api/studio/spaces/${spaceId}/mounts`, {
      kind: "memo",
      source: { tree: "fotos" },
      see: ["team"],
      wizards: "all",
    });
    expect(wrong.status).toBe(400);
    expect((await json(wrong)).error).toContain("There is no tree fotos.");
  });
});
