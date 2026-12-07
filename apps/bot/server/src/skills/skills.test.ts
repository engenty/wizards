import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type TestHome, testHome } from "../test/fakes.ts";

type Request = TestHome["model"]["requests"][number];

/** The names of the tools a request offered the model. */
const offered = (request: Request | undefined): string[] =>
  ((request?.tools ?? []) as { function: { name: string } }[]).map((tool) => tool.function.name);
const system = (request: Request | undefined): string => request?.messages[0]?.content ?? "";

describe("skills", () => {
  let t: TestHome;
  before(async () => {
    t = await testHome("Ada");
  });
  after(() => t.stop());

  test("are read from their folders: a name, a description, the instructions, what calls for them", () => {
    const skills = t.home.skills.list();
    assert.deepEqual(
      skills.map((skill) => skill.name),
      ["app-links", "excel", "google-workspace", "powerpoint", "word"],
    );
    for (const skill of skills) {
      assert.ok(skill.description.length > 20 && skill.description.length < 120, skill.name);
      // A loaded skill has to fit beside a conversation in a small model's context.
      assert.ok(skill.instructions.length < 2600, `${skill.name}: ${skill.instructions.length}`);
    }
    const names = (text: string, files: string[] = []): string[] =>
      t.home.skills
        .matching({ text, files: files.map((name) => ({ id: "", name, mime: "", size: 1 })) })
        .map((skill) => skill.name);
    assert.deepEqual(names("Make a one-page Word document about bees"), ["word"]);
    assert.deepEqual(names("In other words, a word about bees"), []);
    assert.deepEqual(names("Put it into an EXCEL sheet"), ["excel"]);
    assert.deepEqual(names("What is in here?", ["Q3.XLSX"]), ["excel"]);
    assert.deepEqual(names("a slide deck for Monday"), ["powerpoint"]);
    assert.deepEqual(names("Add a row to my Google Sheet"), ["google-workspace"]);
    assert.deepEqual(names("Eine Präsentation als pptx und ein Word-Dokument"), [
      "powerpoint",
      "word",
    ]);
    assert.deepEqual(names("the crossword and the excellent docxy"), []);
  });

  test("Google Docs loads the skill that works through a connection", async () => {
    t.model.script.push({ text: "No Google account is connected. Shall I connect one?" });
    await t.say("Add a paragraph to my Google Doc about bees");
    const request = t.model.requests.at(-1);
    assert.match(system(request), /^Loaded skill "google-workspace":/m);
    assert.match(system(request), /`connection_tools`/);
    assert.match(system(request), /https:\/\/docsmcp\.googleapis\.com\/mcp\/v1/);
    // Not in the prompt: the skill names it, the harness finds and runs it.
    assert.ok(offered(request).includes("tool_call"));
    assert.ok(JSON.stringify(request?.tools).includes("connection_add"));
  });

  test("a skill that is not used goes again", async () => {
    const other = t.home.store.createAgent({
      name: "Clerk",
      kind: "round",
      about: "Keeps papers.",
      instructions: "Keep papers.",
    });
    const skills = t.home.skills;
    skills.hear(other.conversationId, { text: "an Excel sheet" });
    assert.equal(skills.isLoaded(other.conversationId, "excel"), true);
    assert.equal(skills.shows(other.conversationId, "excel_make"), true);
    assert.equal(skills.shows(other.conversationId, "word_make"), false);
    assert.equal(skills.shows(other.conversationId, "ask"), true);
    for (let message = 0; message < 5; message++) skills.hear(other.conversationId, { text: "ok" });
    assert.equal(skills.isLoaded(other.conversationId, "excel"), true);
    skills.hear(other.conversationId, { text: "ok" });
    assert.equal(skills.isLoaded(other.conversationId, "excel"), false);
    assert.doesNotMatch(skills.prompt(other.conversationId), /Loaded skill/);
  });
});
