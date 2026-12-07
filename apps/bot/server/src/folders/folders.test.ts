import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { Folder, FolderListing, FolderPreview, Setup } from "@wizards-bot/protocol";
import { type TestHome, testHome } from "../test/fakes.ts";

describe("a connected folder", () => {
  let t: TestHome;
  let root: string;
  let outside: string;

  before(async () => {
    t = await testHome("Ada");
    root = realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-trips-")));
    outside = realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-outside-")));
    mkdirSync(join(root, "krakow"));
    mkdirSync(join(root, "node_modules"));
    writeFileSync(join(root, "krakow", "plan.md"), "# Plan\nTrain 7:10 from Vienna\n");
    writeFileSync(join(root, "budget.csv"), "item,eur\nhotel,180\n");
    writeFileSync(join(root, "photo.bin"), Buffer.from([0, 1, 2, 3]));
    writeFileSync(join(root, ".secret"), "token");
    writeFileSync(join(root, "node_modules", "x.js"), "x");
    writeFileSync(join(outside, "private.txt"), "not yours");
    symlinkSync(outside, join(root, "link"));
  });
  after(() => t.stop());

  test("is counted before it is connected, without what is hidden", async () => {
    const preview = (await (
      await t.request("/v1/folders/preview", { body: { path: root } })
    ).json()) as FolderPreview;
    assert.deepEqual([preview.files, preview.folders, preview.more], [3, 1, false]);
    assert.equal(preview.path, root);
  });

  test("cannot be the whole disk, the whole home folder, the home's data or a folder that is not there", async () => {
    const status = async (path: string) =>
      (await t.request("/v1/folders/preview", { body: { path } })).status;
    assert.equal(await status("/"), 400);
    assert.equal(await status(homedir()), 400);
    assert.equal(await status(t.home.config.dataDir), 400);
    assert.equal(await status(join(root, "nope")), 404);
    assert.equal(
      (await t.request("/v1/folders", { body: { path: "/", access: "read" } })).status,
      400,
    );
  });

  test("is connected by the person and told to every device", async () => {
    const events: string[] = [];
    const stop = t.home.events.subscribe((stored) => events.push(stored.event.type));
    const folder = (await (
      await t.request("/v1/folders", { body: { path: root, access: "read" } })
    ).json()) as Folder;
    stop();
    assert.equal(folder.access, "read");
    assert.equal(folder.path, root);
    assert.ok(events.includes("folders.updated"));
    const again = (await (
      await t.request("/v1/folders", { body: { path: root, access: "read" } })
    ).json()) as Folder;
    assert.equal(again.id, folder.id);
    const { folders } = (await (await t.request("/v1/folders")).json()) as { folders: Folder[] };
    assert.equal(folders.length, 1);
  });
});

describe("the folder picker", () => {
  let t: TestHome;
  let home: string;
  let was: string | undefined;

  before(async () => {
    t = await testHome("Ada");
    home = realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-home-")));
    mkdirSync(join(home, "Documents", "Trips"), { recursive: true });
    mkdirSync(join(home, ".ssh"));
    writeFileSync(join(home, "Documents", "notes.md"), "# Notes\n");
    was = process.env.HOME;
    process.env.HOME = home;
  });
  after(() => {
    process.env.HOME = was;
    return t.stop();
  });

  const browse = (path?: string) =>
    t.request(`/v1/folders/browse${path === undefined ? "" : `?path=${encodeURIComponent(path)}`}`);

  test("starts at the home folder and lists folders only, nothing hidden", async () => {
    const listing = (await (await browse()).json()) as FolderListing;
    assert.deepEqual([listing.path, listing.parent, listing.home], [home, null, home]);
    assert.deepEqual(
      listing.folders.map((folder) => folder.name),
      ["Documents"],
    );
    const inside = (await (await browse("~/Documents")).json()) as FolderListing;
    assert.equal(inside.parent, home);
    assert.deepEqual(
      inside.folders.map((folder) => folder.name),
      ["Trips"],
    );
  });

  test("completes a half-typed name from its parent", async () => {
    const listing = (await (await browse(join(home, "Documents", "Tr"))).json()) as FolderListing;
    assert.equal(listing.path, join(home, "Documents"));
  });

  test("stays inside the home folder and out of hidden folders", async () => {
    assert.equal((await browse(tmpdir())).status, 400);
    assert.equal((await browse(join(home, ".."))).status, 400);
    assert.equal((await browse("/")).status, 400);
    assert.equal((await browse("~/.ssh")).status, 400);
    symlinkSync(tmpdir(), join(home, "Documents", "out"));
    assert.equal((await browse(join(home, "Documents", "out"))).status, 400);
  });

  test("makes a new folder there and lists it", async () => {
    const made = await t.request("/v1/folders/new", {
      body: { parent: join(home, "Documents"), name: "Gesetze" },
    });
    const listing = (await made.json()) as FolderListing;
    assert.equal(listing.path, join(home, "Documents", "Gesetze"));
    assert.deepEqual(listing.folders, []);
    assert.equal(existsSync(join(home, "Documents", "Gesetze")), true);
    const status = async (parent: string, name: string) =>
      (await t.request("/v1/folders/new", { body: { parent, name } })).status;
    assert.equal(await status(join(home, "Documents"), "Gesetze"), 400);
    assert.equal(await status(join(home, "Documents"), ".hidden"), 400);
    assert.equal(await status(join(home, "Documents"), "a/b"), 400);
    assert.equal(await status(tmpdir(), "escape"), 400);
    assert.equal(existsSync(join(tmpdir(), "escape")), false);
  });
});

describe("the agents' own folder", () => {
  let t: TestHome;
  let home: string;
  let was: string | undefined;

  before(async () => {
    t = await testHome("Ada");
    home = realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-own-")));
    mkdirSync(join(home, "Documents", "Laws"), { recursive: true });
    mkdirSync(join(home, "Documents", "Trips"), { recursive: true });
    was = process.env.HOME;
    process.env.HOME = home;
  });
  after(() => {
    process.env.HOME = was;
    return t.stop();
  });

  const setup = async () => (await (await t.request("/v1/setup")).json()) as Setup;
  const connect = async (body: Record<string, unknown>) =>
    (await t.request("/v1/folders", { body })) as Response;

  test("is made when it is not there, and connected for changes", async () => {
    const made = (await (
      await connect({ path: "~/wizards", access: "read", own: true })
    ).json()) as Folder;
    assert.deepEqual([made.path, made.access, made.own], [join(home, "wizards"), "write", true]);
    assert.equal(existsSync(join(home, "wizards")), true);
    assert.deepEqual((await setup()).ownFolder, {
      path: join(home, "wizards"),
      connected: true,
      exists: true,
    });
  });

  test("other folders the setup connects join the same list", async () => {
    await connect({ path: join(home, "Documents", "Laws"), access: "read" });
    await connect({ path: join(home, "Documents", "Trips"), access: "write" });
    const { folders } = (await (await t.request("/v1/folders")).json()) as { folders: Folder[] };
    assert.deepEqual(
      folders.map((folder) => [folder.name, folder.access, folder.own ?? false]),
      [
        ["Laws", "read", false],
        ["Trips", "write", false],
        ["wizards", "write", true],
      ],
    );
  });

  test("is one folder: choosing another moves the mark, and the first stays connected", async () => {
    await connect({ path: join(home, "Documents", "Laws"), access: "read", own: true });
    const folders = t.home.folders.list();
    assert.deepEqual(
      folders.filter((folder) => folder.own).map((folder) => [folder.name, folder.access]),
      [["Laws", "write"]],
    );
    assert.ok(folders.some((folder) => folder.name === "wizards" && !folder.own));
  });

  test("is made nowhere outside the home folder, and nothing is its own once disconnected", async () => {
    assert.equal(
      (await connect({ path: join(tmpdir(), "wizards-bot-not-here"), access: "write", own: true }))
        .status,
      400,
    );
    assert.equal(existsSync(join(tmpdir(), "wizards-bot-not-here")), false);
    assert.equal((await connect({ path: "~/.hidden", access: "write", own: true })).status, 400);
    const own = t.home.folders.own() as Folder;
    await t.request(`/v1/folders/${own.id}`, { method: "DELETE" });
    assert.equal(t.home.folders.own(), undefined);
    assert.equal((await setup()).ownFolder?.connected, false);
  });

  test("a hosted home's setup has none", async () => {
    const hosted = await testHome("Ben", undefined, {
      config: { manageUrl: "http://127.0.0.1:9" },
    });
    try {
      const view = (await (await hosted.request("/v1/setup")).json()) as Setup;
      assert.equal(view.hosted, true);
      assert.equal(view.ownFolder, undefined);
    } finally {
      hosted.stop();
    }
  });
});

describe("a new folder an agent proposes", () => {
  let t: TestHome;
  let home: string;
  let was: string | undefined;

  before(async () => {
    t = await testHome("Ada");
    home = realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-home-")));
    mkdirSync(join(home, "code"));
    was = process.env.HOME;
    process.env.HOME = home;
  });
  after(() => {
    process.env.HOME = was;
    return t.stop();
  });

  test("every agent of the person may ask to connect a folder", async () => {
    const guide = t.home.store.createAgent({ name: "Guide", kind: "drop", about: "Knows laws." });
    const tools = (
      t.home.folders as unknown as {
        tools(context: unknown): { name: string }[];
      }
    ).tools({
      home: t.home,
      agent: guide,
      conversationId: guide.conversationId,
      draft: { id: "d" },
    });
    assert.ok(tools.some((tool) => tool.name === "folder_connect"));
  });
});

describe("a Bot Server on a server", () => {
  let t: TestHome;
  let files: string;

  before(async () => {
    files = join(realpathSync(mkdtempSync(join(tmpdir(), "wizards-bot-vps-"))), "files");
    t = await testHome("Ada", undefined, { config: { filesDir: files } });
  });
  after(() => t.stop());

  test("has one folder of files, the agents' own, connected for changes from the start", () => {
    const own = t.home.folders.own() as Folder;
    assert.deepEqual([own.path, own.access], [realpathSync(files), "write"]);
  });

  test("picks, makes and connects folders only inside it", async () => {
    const listing = (await (await t.request("/v1/folders/browse")).json()) as FolderListing;
    assert.deepEqual([listing.home, listing.disks], [realpathSync(files), []]);
    const made = await t.request("/v1/folders/new", { body: { parent: files, name: "Laws" } });
    assert.equal(made.status, 200);
    const status = async (path: string) =>
      (await t.request("/v1/folders/preview", { body: { path } })).status;
    assert.equal(await status(join(files, "Laws")), 200);
    assert.equal(await status(tmpdir()), 400);
    assert.equal(await status(homedir()), 400);
  });
});
