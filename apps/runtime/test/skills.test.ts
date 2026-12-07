import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Skills of a space: behind their switch; written, uploaded or added from skills.sh; always on
// in a step's instructions or read on demand with skill_load; refused past their limits; their
// scripts in a step's sandbox once someone switched them on.

const dir = mkdtempSync(join(tmpdir(), "wizards-skills-"));
process.env.DATA_DIR = join(dir, "data");
process.env.APP_URL = "http://localhost:5181";
process.env.LOCAL_ACCESS_KEY = "test-key";
process.env.PLUGINS_DIR = join(dir, "plugins");
process.env.PLUGINS_WATCH = "0";
process.env.PLUGIN_JOBS = "0";
process.env.AI_GATEWAY_API_KEY = "";
process.env.OPENAI_API_KEY = "";
process.env.ANTHROPIC_API_KEY = "";
process.env.FEATURES = "skills=off";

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
const upload = (name: string, data: Uint8Array) => {
  const form = new FormData();
  form.set("file", new File([data], name));
  return app.fetch(
    new Request(url(`/api/studio/spaces/${spaceId}/skills/upload`), {
      method: "POST",
      headers: { cookie, origin: "http://localhost:5181" },
      body: form,
    }),
  );
};
const local = <T>(fn: () => T | Promise<T>) => client.withTenant("local", fn);

/** What skills.sh holds in this test: its search and its registry items. */
const registry: Record<string, { path: string; content: string | null }[]> = {
  "anthropics/skills/pdf": [
    {
      path: "SKILL.md",
      content:
        "---\nname: pdf\ndescription: >\n  Use this skill whenever the user wants\n  to do anything with PDF files.\nlicense: Proprietary\n---\n\n# PDF\n\nRead forms.md for forms.\n",
    },
    { path: "forms.md", content: "# Forms\n\nFill the fields." },
    { path: "scripts/fill.py", content: "print('fill')" },
    { path: "assets/logo.png", content: "\u0000PNG" },
    { path: "assets/font.ttf", content: null },
  ],
  "someone/tools/brandkit": [
    { path: "SKILL.md", content: '---\nname: brandkit\ndescription: "A brand kit"\n---\nBody.' },
  ],
};
let searched = 0;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (address.startsWith("https://skills.sh/api/search")) {
      searched++;
      return Response.json({
        skills: Object.keys(registry).map((id) => ({
          id,
          source: id.split("/").slice(0, 2).join("/"),
          skillId: id.split("/")[2],
          name: id.split("/")[2],
          installs: 1000,
        })),
      });
    }
    if (address.startsWith("https://skills.sh/r/")) {
      const ref = address.slice("https://skills.sh/r/".length);
      const files = registry[ref];
      return files
        ? Response.json({ name: ref.split("/")[2], files })
        : new Response("not found", { status: 404 });
    }
    return realFetch(input, init);
  });
  client = await import("../src/db/client");
  await client.migrateControlDb();
  await client.openTenantDb("local");
  app = (await import("../src/app")).default;
  const entered = await app.fetch(new Request(url("/api/local/enter?k=test-key")));
  cookie = (entered.headers.get("set-cookie") ?? "").split(";")[0];
  const spaces = await import("../src/services/spaces");
  spaceId = (await local(() => spaces.defaultSpace("local"))).id;
}, 60_000);

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("SKILL.md", () => {
  it("reads the front matter skills use: plain, quoted, folded, lists and maps", async () => {
    const { parseSkillMd, skillMd } = await import("@engenty/wizards-shared/skills");
    const read = parseSkillMd(
      [
        "---",
        "name: brand-voice",
        "description: >-",
        "  How we write:",
        "  short and warm.",
        "license: 'Apache-2.0'",
        "allowed-tools: [Read, Grep]",
        "metadata:",
        "  version: \"1.2\"",
        "  author: engenty",
        "---",
        "",
        "# Voice",
      ].join("\n"),
    );
    expect(read).toEqual({
      name: "brand-voice",
      description: "How we write: short and warm.",
      body: "# Voice",
      meta: {
        license: "Apache-2.0",
        "allowed-tools": ["Read", "Grep"],
        metadata: { version: "1.2", author: "engenty" },
      },
    });
    // Written back, it reads the same.
    expect(parseSkillMd(skillMd(read))).toEqual(read);
    expect(() => parseSkillMd("# no front matter")).toThrow(/frontmatter/);
    expect(() => parseSkillMd("---\nname: x\n---\n")).toThrow(/description/);
  });
});

describe("the switch", () => {
  it("keeps skills away while it is off", async () => {
    expect((await send("GET", `/api/studio/spaces/${spaceId}/skills`)).status).toBe(404);
    const { activeSkills } = await import("../src/services/skills");
    await local(async () => {
      const { insertSkill } = await import("../src/services/skills");
      await insertSkill(
        spaceId,
        { name: "hidden", description: "Hidden.", body: "Never shown.", meta: {}, files: [], blobFiles: [] },
        { source: "own", mode: "always" },
      );
      expect(await activeSkills(spaceId)).toEqual({ always: [], demand: [] });
    });
    process.env.FEATURES = "skills=on";
    expect((await send("GET", `/api/studio/spaces/${spaceId}/skills`)).status).toBe(200);
    const listed = await json(send("GET", `/api/studio/spaces/${spaceId}/skills`));
    const hidden = listed.skills.find((s: any) => s.name === "hidden");
    await send("DELETE", `/api/studio/skills/${hidden.id}`);
  });
});

describe("uploads", () => {
  it("take a SKILL.md", async () => {
    const res = await upload(
      "SKILL.md",
      strToU8("---\nname: catering\ndescription: Wie wir ein Angebot aufbauen.\n---\n# Angebot"),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).name).toBe("catering");
  });

  it("take a zip's folder, files that are not text kept for scripts", async () => {
    const zip = zipSync({
      "__MACOSX/._x": strToU8("junk"),
      "angebot/SKILL.md": strToU8("---\nname: angebot\ndescription: Angebote.\n---\nBody"),
      "angebot/references/menu.md": strToU8("# Menü"),
      "angebot/assets/photo.jpg": new Uint8Array([0xff, 0xd8, 0x00, 0x01]),
      "angebot/.hidden.md": strToU8("hidden"),
    });
    const res = await upload("angebot.skill", zip);
    expect(res.status).toBe(200);
    const made = await res.json();
    expect(made.skipped).toEqual([]);
    const skill = await json(send("GET", `/api/studio/skills/${made.id}`));
    expect(skill).toMatchObject({ source: "upload", runScripts: false, files: 2 });
    expect(skill.fileList).toEqual([{ path: "references/menu.md", text: "# Menü" }]);
    expect(skill.blobList).toEqual([
      { path: "assets/photo.jpg", hash: expect.stringMatching(/^[a-f0-9]{64}$/), bytes: 4 },
    ]);
    // The zip to download carries them, byte for byte.
    const downloaded = unzipSync(
      new Uint8Array(await (await send("GET", `/api/studio/skills/${made.id}/zip`)).arrayBuffer()),
    );
    expect([...downloaded["angebot/assets/photo.jpg"]]).toEqual([0xff, 0xd8, 0x00, 0x01]);
  });

  it("leave out files for scripts past their limits", async () => {
    const zip = zipSync({
      "big/SKILL.md": strToU8("---\nname: big\ndescription: Big.\n---\nBody"),
      "big/a.bin": new Uint8Array(4_000_000),
      "big/b.bin": new Uint8Array(4_000_000).fill(1),
      "big/c.bin": new Uint8Array(4_000_000).fill(2),
      "big/d.bin": new Uint8Array(4_000_000).fill(3),
      "big/e.bin": new Uint8Array(4_000_000).fill(4),
      "big/f.bin": new Uint8Array(4_000_000).fill(5),
    });
    const made = await json(upload("big.zip", zip));
    expect(made.skipped).toEqual([{ path: "f.bin", reason: "size" }]);
    const skill = await json(send("GET", `/api/studio/skills/${made.id}`));
    expect(skill.blobList).toHaveLength(5);
    await send("DELETE", `/api/studio/skills/${made.id}`);
  });
});

describe("skills.sh", () => {
  it("finds skills, marks the official ones and the ones the space has", async () => {
    const { hits } = await json(send("GET", `/api/studio/spaces/${spaceId}/skills/registry?q=pdf`));
    expect(hits).toEqual([
      expect.objectContaining({ ref: "anthropics/skills/pdf", official: true, added: false }),
      expect.objectContaining({ ref: "someone/tools/brandkit", official: false }),
    ]);
    const before = searched;
    await send("GET", `/api/studio/spaces/${spaceId}/skills/registry?q=p`);
    expect(searched).toBe(before);
  });

  it("shows a skill whole before it is added", async () => {
    const preview = await json(
      send("GET", `/api/studio/spaces/${spaceId}/skills/registry/preview?ref=anthropics/skills/pdf`),
    );
    expect(preview).toMatchObject({
      name: "pdf",
      description: "Use this skill whenever the user wants to do anything with PDF files.",
      official: true,
      meta: { license: "Proprietary" },
    });
    expect(preview.fileList.map((f: any) => f.path)).toEqual(["forms.md", "scripts/fill.py"]);
    expect(preview.blobList).toEqual([{ path: "assets/logo.png", bytes: 4 }]);
    // A file skills.sh hands out without its content can't come along.
    expect(preview.skipped).toEqual([{ path: "assets/font.ttf", reason: "binary" }]);
  });
});
