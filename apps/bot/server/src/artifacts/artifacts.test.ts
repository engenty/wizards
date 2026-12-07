import assert from "node:assert/strict";
import { get } from "node:http";
import { after, before, describe, test } from "node:test";
import type { Artifact, ArtifactMeta, Event } from "@wizards-bot/protocol";
import { type TestHome, testHome } from "../test/fakes.ts";
import { checkPage, PAGE_POLICY, pageHeaderPolicy, wrapPage } from "./page.ts";

const CHART = `<h1>Rain in March</h1>
<svg id="chart" viewBox="0 0 400 200"></svg>
<script src="/artifact-lib/d3.js"></script>
<script>d3.select("#chart").append("rect").attr("width", 40).attr("height", 120);</script>`;

/** A policy as its directives, each with its sources. */
const directives = (policy: string): Map<string, string[]> =>
  new Map(
    policy.split(";").map((directive) => {
      const [name = "", ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    }),
  );

describe("the policy of an artifact's page", () => {
  const policy = directives(PAGE_POLICY);
  const header = directives(pageHeaderPolicy());

  test("names no address on the network", () => {
    // Everything a page may load is written in it.
    const inPage = new Set(["'none'", "'unsafe-inline'", "data:", "blob:"]);
    for (const [name, sources] of policy) {
      for (const source of sources) assert.ok(inPage.has(source), `${name} allows ${source}`);
    }
    assert.deepEqual(policy.get("default-src"), ["'none'"]);
    assert.deepEqual(policy.get("connect-src"), ["'none'"]);
    assert.deepEqual(policy.get("form-action"), ["'none'"]);
    assert.deepEqual(policy.get("base-uri"), ["'none'"]);
    assert.ok(!PAGE_POLICY.includes("unsafe-eval"));
  });

  test("names the home nowhere: a page asks no one, not even for a library", () => {
    for (const [name, sources] of policy) assert.ok(!sources.includes("'self'"), name);
    // `data:` is for the modules of the import map, whose address is their own text.
    assert.deepEqual(policy.get("script-src"), ["'unsafe-inline'", "data:"]);
    assert.deepEqual(policy.get("img-src"), ["data:", "blob:"]);
    assert.deepEqual(policy.get("style-src"), ["'unsafe-inline'"]);
  });

  test("as a header gives the page an origin of its own, and only the home may frame it", () => {
    assert.deepEqual(header.get("sandbox"), ["allow-scripts", "allow-modals"]);
    assert.deepEqual(header.get("frame-ancestors"), ["'self'"]);
    for (const [name, sources] of policy) assert.deepEqual(header.get(name), sources);
  });
});

describe("the page the home wraps", () => {
  const content =
    '<meta http-equiv="content-security-policy" content="default-src *"><p id="own">Hello</p>';
  const page = wrapPage({ title: "</title><script>alert(1)</script>", content });

  test("puts the home's policy before anything the agent wrote", () => {
    const policy = page.indexOf(
      `<meta http-equiv="content-security-policy" content="${PAGE_POLICY}">`,
    );
    assert.ok(policy > 0);
    assert.ok(policy < page.indexOf("<title>"));
    assert.ok(page.indexOf("</head>") < page.indexOf(content));
    // The title is text: it opens no tag.
    assert.ok(page.includes("<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>"));
    assert.equal(page.split("alert(1)").length, 2);
  });

  test("prints when its frame asks, and maps nothing a page does not import", () => {
    const map = /<script type="importmap">(.*?)<\/script>/.exec(page)?.[1] ?? "";
    assert.deepEqual(JSON.parse(map), { imports: {} });
    assert.match(page, /event\.data\.type === "artifact\.print"\) print\(\)/);
  });
});

describe("a page with libraries", () => {
  const importsOf = (page: string): Record<string, string> =>
    (
      JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(page)?.[1] ?? "{}") as {
        imports: Record<string, string>;
      }
    ).imports;
  const textOfModule = (address = ""): string =>
    decodeURIComponent(address.replace(/^data:text\/javascript;charset=utf-8,/, ""));

  test("holds D3 where its tag stood, and names no address of the home", () => {
    const page = wrapPage({ title: "Rain", content: CHART });
    assert.match(page, /<script>\/\/ https:\/\/d3js\.org v7\./);
    assert.ok(!page.includes("/artifact-lib/"));
    // The page's own script still follows the library.
    assert.ok(page.indexOf("d3js.org") < page.indexOf('d3.select("#chart")'));
    // Nothing in the library ends its tag early.
    assert.equal(page.split("</script>").length - 1, 4);
  });

  test("holds three.js and the addons it imports as modules that are their own address", () => {
    const page = wrapPage({
      title: "Scene",
      content: `<canvas id="c"></canvas><script type="module">
        import * as THREE from "three";
        import { OrbitControls } from "three/addons/controls/OrbitControls.js";
      </script>`,
    });
    const imports = importsOf(page);
    assert.deepEqual(Object.keys(imports).sort(), [
      "three",
      "three/addons/controls/OrbitControls.js",
      "three/core",
    ]);
    for (const address of Object.values(imports)) {
      assert.match(address, /^data:text\/javascript;charset=utf-8,/);
      // Written into a script tag as it is: nothing in it can end the tag.
      assert.ok(!address.includes("<"));
    }
    // three.js names its core as the import map does, not by a path beside itself.
    const three = textOfModule(imports.three);
    assert.match(three, /from 'three\/core'/);
    assert.ok(!/from '\.\//.test(three));
    assert.match(textOfModule(imports["three/addons/controls/OrbitControls.js"]), /from 'three'/);
  });

  test("names an addon's neighbours as the page would, and follows them", () => {
    const imports = importsOf(
      wrapPage({
        title: "Model",
        content:
          '<script type="module">import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";</script>',
      }),
    );
    const loader = textOfModule(imports["three/addons/loaders/GLTFLoader.js"]);
    assert.match(loader, /from 'three\/addons\/utils\/BufferGeometryUtils\.js'/);
    assert.ok(!/from '\.\.\//.test(loader));
    assert.ok("three/addons/utils/BufferGeometryUtils.js" in imports);
    assert.ok("three" in imports && "three/core" in imports);
  });
});

describe("the check of a page", () => {
  test("lets a page pass that holds everything itself", () => {
    assert.deepEqual(checkPage(CHART), { refused: [], notes: [] });
    const scene = `<canvas id="c"></canvas><script type="module">
      import * as THREE from "three";
      import { OrbitControls } from "three/addons/controls/OrbitControls.js";
    </script><img src="data:image/png;base64,AAAA"><svg><use href="#mark"/></svg>
    <a href="https://example.com">a link</a>`;
    assert.deepEqual(checkPage(scene), { refused: [], notes: [] });
  });

  test("reads a tag inside a script or a comment as text, not as markup", () => {
    const page = `<!-- <script src="https://cdn.example/d3.js"></script> -->
      <script>el.innerHTML = '<img src="' + picture + '">';</script>`;
    assert.deepEqual(checkPage(page).refused, []);
  });
});

describe("artifacts of a home", () => {
  let t: TestHome;
  let conversationId: string;
  let id: string;
  before(async () => {
    t = await testHome("Ada");
    conversationId = t.home.store.mainAgent().conversationId;
  });
  after(() => t.stop());

  /** Asks without a token, and with the path exactly as written. */
  const bare = (path: string): Promise<{ status: number; headers: Headers; text: string }> =>
    new Promise((resolve, reject) => {
      get(`${t.url}${path}`, { path }, (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          text += chunk;
        });
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: new Headers(response.headers as Record<string, string>),
            text,
          }),
        );
      }).on("error", reject);
    });

  test("an agent makes one; it is named in the message and told to the devices", async () => {
    const events: Event[] = [];
    const stop = t.home.events.subscribe((stored) => events.push(stored.event));
    t.model.script.push(
      { calls: [{ name: "artifact_write", arguments: { title: "Rain in March", html: CHART } }] },
      { text: "The chart is beside the chat." },
    );
    const reply = await t.say("Chart the rain");
    stop();
    const part = reply.parts.find((candidate) => candidate.type === "artifact");
    assert.equal(part?.title, "Rain in March");
    id = part?.artifactId as string;
    assert.match(id, /^art_/);
    const told = events.find((event) => event.type === "artifact.updated");
    assert.deepEqual(told?.artifact, {
      id,
      title: "Rain in March",
      format: "html",
      version: 1,
      updatedAt: told?.artifact.updatedAt,
      conversationId,
    });
    const result = t.model.requests.at(-1)?.messages.find((message) => message.role === "tool");
    assert.match(result?.content ?? "", /^Saved as art_\w+, version 1\./);
  });

  test("a device reads it, with its page's address, and lists a conversation's artifacts", async () => {
    const artifact = (await (await t.request(`/v1/artifacts/${id}`)).json()) as Artifact;
    assert.equal(artifact.content, CHART);
    assert.equal(artifact.version, 1);
    assert.match(artifact.page, new RegExp(`^/v1/artifacts/${id}/page\\?until=\\d+&key=[\\w-]+$`));
    const list = (await (
      await t.request(`/v1/conversations/${conversationId}/artifacts`)
    ).json()) as {
      artifacts: ArtifactMeta[];
    };
    assert.deepEqual(
      list.artifacts.map((entry) => [entry.id, entry.title, entry.version]),
      [[id, "Rain in March", 1]],
    );
    assert.equal((await t.request("/v1/artifacts/art_none")).status, 404);
    assert.equal((await fetch(`${t.url}/v1/artifacts/${id}`)).status, 401);
  });

  test("a second write with its id is a new version, and the first one is kept", async () => {
    const next = CHART.replace("March", "April");
    t.model.script.push(
      { calls: [{ name: "artifact_read", arguments: { id } }] },
      {
        calls: [{ name: "artifact_write", arguments: { id, title: "Rain in April", html: next } }],
      },
      { text: "Changed." },
    );
    await t.say("Make it April");
    const read = t.model.requests
      .at(-1)
      ?.messages.filter((message) => message.role === "tool")
      .map((message) => message.content);
    assert.ok(read?.some((text) => text.startsWith("# Rain in March (version 1)\n\n<h1>")));
    const artifact = t.home.artifacts.get(id);
    assert.deepEqual([artifact?.version, artifact?.title], [2, "Rain in April"]);
    assert.equal(t.home.artifacts.version(id, 1), CHART);
    assert.equal(t.home.artifacts.version(id, 2), next);
    assert.equal(t.home.artifacts.list(conversationId).length, 1);
  });

  test("its page opens with its key and without a token, closed off by its headers", async () => {
    const { page } = (await (await t.request(`/v1/artifacts/${id}`)).json()) as Artifact;
    const answer = await bare(page);
    assert.equal(answer.status, 200);
    assert.match(answer.headers.get("content-type") ?? "", /^text\/html/);
    assert.equal(answer.headers.get("content-security-policy"), pageHeaderPolicy());
    // The studio the team works in shows the home's page, and with it this one.
    t.home.db.setMeta("studio.mcp", "https://studio.example/api/mcp");
    assert.match(
      (await bare(page)).headers.get("content-security-policy") ?? "",
      /frame-ancestors 'self' https:\/\/studio\.example$/,
    );
    t.home.db.setMeta("studio.mcp", "");
    assert.equal(answer.headers.get("cache-control"), "private, no-store");
    assert.equal(answer.headers.get("referrer-policy"), "no-referrer");
    assert.equal(answer.headers.get("x-content-type-options"), "nosniff");
    assert.equal(answer.headers.get("access-control-allow-origin"), null);
    assert.ok(answer.text.includes("<title>Rain in April</title>"));
    assert.ok(answer.text.includes("<h1>Rain in April</h1>"));
    // Neither the device's token nor the key is written into the page.
    assert.ok(!answer.text.includes(t.token));
    assert.ok(!answer.text.includes(new URL(page, t.url).searchParams.get("key") as string));
  });

  test("a page's address stops working after an hour, and opens no other page", async () => {
    const other = t.home.artifacts.write({
      title: "Other",
      content: "<p>Other</p>",
      conversationId,
    });
    const path = t.home.artifacts.pagePath(id);
    const key = new URL(path, t.url).search;
    const refusedWith = async (candidate: string) => {
      const answer = await bare(candidate);
      assert.equal(answer.status, 403, candidate);
      assert.ok(!answer.text.includes("Rain in April"));
      assert.ok(!answer.text.includes("Other</p>"));
    };
    await refusedWith(`/v1/artifacts/${id}/page`);
    await refusedWith(`/v1/artifacts/${id}/page${key.slice(0, -2)}xx`);
    await refusedWith(`/v1/artifacts/${other.id}/page${key}`);
    await refusedWith(t.home.artifacts.pagePath(id, Date.now() - 61 * 60_000));
    // A later time with the old key is not signed.
    await refusedWith(path.replace(/until=\d+/, `until=${Math.floor(Date.now() / 1000) + 86_400}`));
    assert.equal((await bare(path)).status, 200);
  });

  test("the key of a page opens none of the home's routes", async () => {
    const key = new URL(t.home.artifacts.pagePath(id), t.url).search;
    for (const path of [
      `/v1/artifacts/${id}`,
      `/v1/conversations/${conversationId}/artifacts`,
      `/v1/conversations/${conversationId}/messages`,
      "/v1/agents",
      "/v1/items",
      "/v1/events",
    ]) {
      assert.equal((await bare(`${path}${key}`)).status, 401, path);
    }
  });

  test("nothing answers a page across origins, and there is no address for a library", async () => {
    const withToken = await t.request("/v1/agents");
    assert.equal(withToken.headers.get("access-control-allow-origin"), null);
    for (const path of ["/v1/home", "/", t.home.artifacts.pagePath(id)]) {
      assert.equal((await bare(path)).headers.get("access-control-allow-origin"), null, path);
    }
    for (const path of ["/artifact-lib/d3.js", "/artifact-lib/three.js"]) {
      const answer = await bare(path);
      assert.ok(!answer.text.includes("d3js.org") && !answer.text.includes("THREE"), path);
      assert.equal(answer.headers.get("access-control-allow-origin"), null, path);
    }
  });

  test("a page travels in one piece with its library, packed where the browser takes that", async () => {
    const chart = t.home.artifacts.write({ title: "Rain", content: CHART, conversationId });
    const path = t.home.artifacts.pagePath(chart.id);
    const plain = await bare(path);
    assert.equal(plain.headers.get("content-encoding"), null);
    assert.match(plain.text, /<script>\/\/ https:\/\/d3js\.org v7\./);
    assert.ok(!plain.text.includes("/artifact-lib/"));
    // fetch asks for gzip and unpacks it.
    const packed = await fetch(`${t.url}${path}`);
    assert.equal(packed.headers.get("content-encoding"), "gzip");
    assert.equal(await packed.text(), plain.text);
  });
});
